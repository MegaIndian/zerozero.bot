import { spawn } from 'node:child_process';

// Only the local Codex app-server supplies this URL. Never take it from a request.
export function loginUrl(raw: unknown) {
  if (typeof raw !== 'string' || !raw.startsWith('https://') || /[\s\\]/.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password || !['https://auth.openai.com', 'https://chatgpt.com'].includes(url.origin)) return null;
    return url.href;
  } catch { return null; }
}

export async function openLogin(raw: string, desktop = (globalThis as any).__zzbLoginBrowser,
  launch = spawn, platform = process.platform) {
  const url = loginUrl(raw);
  if (!url || process.env.ZZB_NO_BROWSER) return false;
  try {
    if (desktop) {
      await desktop(url);
      return true;
    }
    // Keep OAuth parameters out of shell syntax, including Windows cmd /c start.
    const windows = platform === 'win32';
    const child = launch(windows ? 'powershell.exe' : platform === 'darwin' ? 'open' : 'xdg-open',
      windows ? ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath $env:ZZB_LOGIN_URL -ErrorAction Stop'] : [url],
      { windowsHide: true, stdio: 'ignore', env: windows ? { ...process.env, ZZB_LOGIN_URL: url } : process.env });
    return await new Promise<boolean>(resolve => {
      const timer = setTimeout(() => resolve(false), 5000);
      child.once('error', () => { clearTimeout(timer); resolve(false); });
      child.once('exit', code => { clearTimeout(timer); resolve(code === 0); });
    });
  } catch { return false; }
}
