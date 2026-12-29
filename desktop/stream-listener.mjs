// The server renews permission twice a second. Losing permission must destroy
// the renderer immediately, even when the same connection can recover.
import { app, BrowserWindow, session, ipcMain } from 'electron';
import { registerStreamMoonshine } from './moonshine.mjs';
import { get } from 'node:http';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const key = process.env.ZZB_LISTENER_KEY;
const base = 'http://127.0.0.1:' + Number(process.env.PORT);
const page = base + '/stream-listener.html';
const lease = 1200;
app.setPath('userData', join(app.getPath('appData'), 'ZeroVoice-' + Number(process.env.PORT)));
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (!key || !app.requestSingleInstanceLock()) app.exit(2);
app.on('window-all-closed', () => {});

let win, deadline = 0, monotonicDeadline = 0, last, closing = false, suspended = false;
function report(reason, ageMs) {
  // One bounded diagnostic. Never include a frame, device, URL, key or error text.
  try {
    writeFileSync(join(app.getPath('userData'), 'listener-status.json'),
      JSON.stringify({ time: Date.now(), reason, ageMs: Math.round(ageMs) }));
  } catch { /* diagnostics must not control permission */ }
}
const setSpeechModel = registerStreamMoonshine(ipcMain, allowed);
function stop() {
  setSpeechModel(null);
  deadline = monotonicDeadline = 0;
  const old = win;
  win = null;
  if (old && !old.isDestroyed()) old.destroy();
}
function suspend(reason, age) {
  stop();
  if (!suspended) report(reason, age);
  suspended = true;
}
function fail(reason) {
  if (closing) return;
  closing = true;
  stop();
  report(reason, performance.now() - last);
  app.exit(1);
}
app.on('before-quit', () => { closing = true; stop(); });
function expired() {
  return Date.now() >= deadline || performance.now() >= monotonicDeadline;
}
function allowed(contents) {
  return !!win && contents === win.webContents && contents.getURL() === page && !expired();
}
function receive(line) {
  if (closing) return;
  try {
    const { key: proof, at, on, micId, speechModel } = JSON.parse(line);
    if (proof !== key || !Number.isFinite(at)) return fail('invalid-frame');
    const age = Date.now() - at;
    if (age < 0 || age >= lease) return suspend(age < 0 ? 'future-frame' : 'stale-frame', age);
    if (win && expired()) stop();
    last = performance.now();
    suspended = false;
    if (on !== true) return stop();
    setSpeechModel(speechModel);
    deadline = at + lease;
    monotonicDeadline = last + lease - age;
    if (!win) {
      const current = win = new BrowserWindow({ show: false, webPreferences: {
        preload: fileURLToPath(new URL('./stream-preload.cjs', import.meta.url)),
        sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
      } });
      current.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      current.webContents.on('will-navigate', e => e.preventDefault());
      current.webContents.on('render-process-gone', () => { if (win === current) fail('renderer-gone'); });
      current.loadURL(page).catch(() => { if (win === current) fail('page-load'); });
    }
    if (allowed(win.webContents) && !win.webContents.isLoading()) win.webContents.send('permission', { on, micId, speechModel });
  } catch { fail('invalid-message'); }
}
app.whenReady().then(() => {
  session.defaultSession.setPermissionCheckHandler((wc, permission, origin, details) =>
    permission === 'media' && details.mediaType === 'audio' && allowed(wc));
  session.defaultSession.setPermissionRequestHandler((wc, permission, answer, details) =>
    answer(permission === 'media' && details.mediaTypes?.join() === 'audio' && allowed(wc)));
  last = performance.now();
  setInterval(() => {
    const gap = performance.now() - last;
    if (gap >= 15000) return fail('connection-stalled');
    if ((win && expired()) || gap >= lease) suspend('heartbeat-gap', gap);
  }, 100);
  get(base + '/api/voice/permission', { headers: { 'x-voice-client': 'desktop' } }, res => {
    if (res.statusCode !== 200) return fail('http-status');
    res.on('close', () => fail('connection-closed'));
    res.on('error', () => fail('connection-error'));
    createInterface({ input: res }).on('error', () => fail('read-error')).on('line', receive);
  }).on('error', () => fail('request-error'));
});
