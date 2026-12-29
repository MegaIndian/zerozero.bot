import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

// One outstanding request, including startup. No audio files or listening socket.
function openEngine() {
  // Launch directly, so kill() targets inference itself instead of the Windows venv launcher.
  const cfg = readFileSync(new URL('../.moonshine/pyvenv.cfg', import.meta.url), 'utf8');
  const exe = /^executable = (.+)$/m.exec(cfg)?.[1];
  if (!exe) throw new Error('Missing local runtime');
  const child = spawn(exe, ['-I', '-S', '-B', fileURLToPath(new URL('./moonshine.py', import.meta.url))], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    env: { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP },
  });
  let pending, closed = false;
  function close() {
    if (closed) return;
    closed = true;
    child.stdin.destroy();
    child.kill();
    pending?.(null);
  }
  child.once('error', close);
  child.once('exit', close);
  child.stdin.on('error', close);
  createInterface({ input: child.stdout }).on('line', line => {
    try {
      const events = JSON.parse(line);
      if (!pending || !Array.isArray(events)) return close();
      pending(events);
    } catch { close(); }
  });
  function request(block) {
    if (closed || pending) return null;
    return new Promise(resolve => {
      const timer = setTimeout(close, block ? 3000 : 20000);
      pending = result => {
        clearTimeout(timer);
        pending = null;
        resolve(result);
      };
      if (block) child.stdin.write(Buffer.from(block.buffer, block.byteOffset, block.byteLength));
    });
  }
  return { request, close };
}

// A model change can revoke Small while the microphone remains permitted.
export function registerStreamMoonshine(ipc, allowed, createEngine) {
  let small = false;
  const stop = registerMoonshine(ipc, wc => small && allowed(wc), createEngine);
  return (model) => {
    small = model === 'moonshine-small';
    if (!small) stop();
  };
}

export function registerMoonshine(ipc, allowed, createEngine = openEngine) {
  let engine;
  function stop() {
    engine?.close();
    engine = null;
  }
  ipc.handle('moonshine', async (event, action, block) => {
    const permitted = () => allowed(event.sender) && event.senderFrame === event.sender.mainFrame;
    if (!permitted()) return null;
    if (action === 'stop') { stop(); return null; }
    try {
      if (action === 'start') {
        stop();
        engine = createEngine();
      } else if (action !== 'audio' || !(block instanceof Float32Array) || block.length !== 1280) return null;
      const current = engine;
      if (!current) return null;
      const result = await current.request(action === 'audio' ? block : null);
      if (current !== engine) return null;
      if (result && permitted()) return result;
    } catch { /* Only a generic failure reaches the page. */ }
    stop();
    return null;
  });
  return stop;
}
