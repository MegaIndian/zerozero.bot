import { execFile } from 'node:child_process';
import { win32 } from 'node:path';

// One explicit request, no polling. WMI returns a separate utilization counter
// per process and engine. Combine the same engine across our own processes only.
export function gpuProbe(getMetrics, run = execFile) {
  let pending;
  async function read() {
    try {
      const ids = new Set((await getMetrics()).map(p => p.pid).filter(pid => Number.isSafeInteger(pid) && pid > 0));
      if (!ids.size) return null;
      const filter = [...ids].map(id => `Name LIKE 'pid[_]${id}[_]%'`).join(' OR ');
      const command = `$ErrorActionPreference = 'Stop'
        Get-CimInstance -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -Filter "${filter}" -Property Name,UtilizationPercentage -OperationTimeoutSec 2 |
          Select-Object Name,UtilizationPercentage | ConvertTo-Json -Compress`;
      const exe = win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const output = await new Promise((resolve, reject) => {
        run(exe, ['-NoProfile', '-NonInteractive', '-Command', command],
          { windowsHide: true, timeout: 4000, maxBuffer: 128 * 1024 },
          (error, stdout) => error ? reject(error) : resolve(stdout));
      });
      const engines = new Map();
      for (const row of [].concat(JSON.parse(output))) {
        const match = /^pid_(\d+)_(luid_.+_phys_\d+_eng_\d+)_engtype_/i.exec(row?.Name);
        if (!match || !ids.has(Number(match[1]))) continue;
        const value = row.UtilizationPercentage;
        if (!Number.isFinite(value) || value < 0 || value > 100) return null;
        engines.set(match[2], (engines.get(match[2]) || 0) + value);
      }
      return engines.size ? Math.min(100, Math.max(...engines.values())) : null;
    } catch {
      return null;
    }
  }
  return () => pending ??= read().finally(() => { pending = undefined; });
}

export const sampleGpu = process.platform === 'win32'
  ? gpuProbe(async () => (await import('electron')).app.getAppMetrics())
  : async () => null;
