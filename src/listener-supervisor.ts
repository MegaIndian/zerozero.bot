import type { ChildProcess } from 'node:child_process';

/** One listener at a time. Retry faults only after the previous child has closed. */
export function superviseListener(launch: () => ChildProcess) {
  let child: ChildProcess | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let delay = 5000;

  function retry() {
    if (stopped || timer) return;
    timer = setTimeout(start, delay);
    timer.unref();
    delay = Math.min(60000, delay * 2);
  }

  function start() {
    timer = undefined;
    if (stopped || child) return;
    const started = Date.now();
    try {
      child = launch();
    } catch {
      console.error('Cannot launch the desktop Voice listener.');
      retry();
      return;
    }
    child.once('error', () => console.error('Desktop Voice listener process error.'));
    child.once('close', (code) => {
      child = undefined;
      // Clean quit or an existing instance already owns this port.
      if (stopped || code === 0 || code === 2) return;
      if (Date.now() - started >= 60000) delay = 5000;
      console.error('Desktop Voice listener stopped. Retrying in %d seconds.', delay / 1000);
      retry();
    });
  }

  start();
  return () => {
    stopped = true;
    clearTimeout(timer);
    if (child && !child.killed) child.kill();
  };
}
