// Start-up smoke test: launches the server with a temporary data directory,
// verifies core endpoints return HTTP 200, and shuts the process down cleanly.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 4799;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const STARTUP_TIMEOUT_MS = 15_000;
const POLL_INTERVAL_MS = 150;
const ENDPOINTS = ['/', '/stage.html', '/api/stats'] as const;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForReady(child: ChildProcess, logs: () => string): Promise<void> {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`server exited early with code ${child.exitCode}\n${logs()}`);
    }
    // Only probe once this child has bound the port, not an existing app on it.
    if (!logs().includes(`zerozero.bot is running: ${BASE_URL} `)) {
      await delay(POLL_INTERVAL_MS);
      continue;
    }
    try {
      const res = await fetch(`${BASE_URL}/api/stats`);
      if (res.ok) return;
    } catch {
      // Server not listening yet.
    }
    await delay(POLL_INTERVAL_MS);
  }
  throw new Error(`server did not become ready within ${STARTUP_TIMEOUT_MS}ms\n${logs()}`);
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  const closed = new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
  });
  child.kill('SIGTERM');
  const timeout = delay(3000).then(() => {
    if (child.exitCode === null) child.kill('SIGKILL');
  });
  await Promise.race([closed, timeout]);
}

async function main(): Promise<void> {
  const tempDir = mkdtempSync(join(tmpdir(), 'zerozero-smoke-'));
  let output = '';
  const child = spawn(process.execPath, ['src/server.ts', '--no-open'], {
    env: {
      ...process.env,
      PORT: String(PORT),
      ZEROZERO_BOT_DATA: tempDir,
      ZZB_SECRET_SERVICE: `ZeroZeroBotSmoke-${randomUUID()}`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stdout?.on('data', (chunk: Buffer) => {
    output += chunk.toString();
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    output += chunk.toString();
  });

  try {
    await waitForReady(child, () => output.trim());
    for (const path of ENDPOINTS) {
      const res = await fetch(`${BASE_URL}${path}`);
      if (res.status !== 200) {
        throw new Error(`GET ${path} returned status ${res.status}, expected 200`);
      }
    }
    const switchTo = (id: string) => fetch(BASE_URL + '/api/profiles/switch', {
      method: 'POST', headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    assert.equal((await switchTo('missing')).status, 400);
    for (const id of ['test', 'stream']) {
      const res = await switchTo(id);
      assert.equal(res.status, 200);
      assert.equal((await res.json()).active, id);
    }
    console.log(`smoke test passed (${ENDPOINTS.join(', ')} returned 200)`);
  } finally {
    await stopChild(child);
    rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`smoke test failed: ${message}`);
  process.exit(1);
});
