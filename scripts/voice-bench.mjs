// Isolated Electron fixture. No bot, profile, real media, chat or OBS connection.
import { app, BrowserWindow, ipcMain, session } from 'electron';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { registerMoonshine } from '../desktop/moonshine.mjs';

const model = process.argv.at(-1);
if (!['auto', 'moonshine-small'].includes(model)) throw Error('Choose a benchmark model');
app.setPath('userData', resolve('.moonshine/bench-data'));
app.commandLine.appendSwitch('lang', 'en-US');
app.disableHardwareAcceleration();
const fixtures = JSON.parse(readFileSync('scripts/voice-fixtures.json'));
const pcm = [];
const clips = [];
let samples = 0;
for (const [i, [ref, terms]] of fixtures.entries()) {
  const wav = readFileSync('.moonshine/' + i + '.wav');
  const start = wav.indexOf('data') + 8;
  const audio = new Int16Array(wav.buffer, wav.byteOffset + start, wav.readUInt32LE(start - 4) / 2);
  const loud = x => Math.abs(x) > 400;
  const speech = Float32Array.from(audio.subarray(audio.findIndex(loud), audio.findLastIndex(loud) + 1), x => x / 32768);
  clips.push({ ref, terms, begin: samples / 16, end: (samples + speech.length) / 16, events: [] });
  // At least 1.6 s quiet for endpointing. Align each clip to 80 ms.
  const pad = 25600 + (1280 - speech.length % 1280) % 1280;
  pcm.push(Buffer.from(speech.buffer), Buffer.alloc(pad * 4));
  samples += speech.length + pad;
}
const data = Buffer.concat(pcm);
function fakeCapture() {
  if (!/^en\b/i.test(navigator.language)) throw Error('English required');
  Object.defineProperty(navigator, 'mediaDevices', { value: {
    getUserMedia: async () => ({ getTracks: () => [], getAudioTracks: () => [] }),
    enumerateDevices: async () => [],
  } });
  window.AudioContext = class {
    sampleRate = 16000;
    state = 'running';
    audioWorklet = { addModule: async () => {} };
    async resume() {}
    async close() {}
    createMediaStreamSource() {
      return { async connect(tap) {
        const x = new Float32Array(await (await fetch('/pcm')).arrayBuffer());
        const start = Date.now() + 150;
        await fetch('/begin/' + start);
        let i = 0;
        function tick() {
          while (i < x.length && Date.now() >= start + (i + 128) / 16) {
            tap.port.onmessage({ data: x.subarray(i, i + 128) });
            i += 128;
          }
          if (i < x.length) setTimeout(tick, Math.max(1, start + (i + 128) / 16 - Date.now()));
          else setTimeout(() => fetch('/done'), 250);
        }
        tick();
      } };
    }
  };
  window.AudioWorkletNode = class { port = {}; };
  setInterval(() => {
    const s = document.querySelector('[data-status]')?.textContent || '';
    if (/could not|stopped|problem|blocked/i.test(s)) fetch('/failed');
  }, 500);
}
const words = s => s.toLowerCase().match(/[a-z0-9]+/g) || [];
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (const x of a) {
    const next = [row[0] + 1];
    b.forEach((y, j) => next.push(Math.min(next[j] + 1, row[j + 1] + 1, row[j] + Number(x !== y))));
    row = next;
  }
  return row.at(-1);
}
function scores() {
  const partial = [], final = [];
  let errors = 0, total = 0, hits = 0, keywords = 0;
  for (const { ref, terms, begin, end, events } of clips.slice(1)) {
    const first = events.find(e => e.stage !== 'final');
    const finals = events.filter(e => e.stage === 'final');
    if (first) partial.push(first.at - begin);
    if (finals.length) final.push(finals.at(-1).at - end);
    const got = words(finals.map(e => e.text).join(' '));
    total += words(ref).length;
    errors += distance(words(ref), got);
    hits += terms.filter(t => got.includes(t)).length;
    keywords += terms.length;
  }
  return { partial, final, errors, total, hits, keywords };
}
let start, win;
const stop = registerMoonshine(ipcMain, wc => model === 'moonshine-small' && wc === win?.webContents);
function finish(code) {
  stop();
  app.exit(code);
}
const server = createServer(async (req, res) => {
  const url = req.url;
  if (url === '/') {
    res.setHeader('Content-Type', 'text/html');
    return res.end('<!doctype html><nav class="nav"></nav><script>(' + fakeCapture + ')()</script><script src="/voice.js"></script>');
  }
  if (['/voice.js', '/stt-worker.js', '/voice.css'].includes(url)) {
    res.setHeader('Content-Type', url.endsWith('js') ? 'text/javascript' : 'text/css');
    return res.end(readFileSync('public' + url));
  }
  if (url === '/pcm') return res.end(data);
  if (url.startsWith('/begin/')) {
    start = Number(url.split('/').at(-1));
    console.log('BENCH ' + JSON.stringify({ begin: start + clips[1].begin, end: start + samples / 16 }));
  }
  if (url === '/api/voice/heard') {
    let raw = '';
    for await (const part of req) raw += part;
    const { text, stage, failed } = JSON.parse(raw);
    if (failed) return finish(2);
    const at = Date.now() - start;
    if (text) clips.findLast(c => c.begin <= at)?.events.push({ at, text, stage });
    return res.end('{"accepted":true}');
  }
  res.end();
  if (url === '/failed') finish(3);
  if (url === '/done') {
    console.log('BENCH ' + JSON.stringify(scores()));
    setTimeout(() => finish(0), 100);
  }
});
app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_, __, reply) => reply(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  server.listen(0, '127.0.0.1', async () => {
    win = new BrowserWindow({ show: false, webPreferences: {
      preload: resolve('desktop/stream-preload.cjs'), sandbox: true, contextIsolation: true,
      nodeIntegration: false, backgroundThrottling: false,
    } });
    win.webContents.on('render-process-gone', () => finish(4));
    await win.loadURL('http://127.0.0.1:' + server.address().port);
    console.log('BENCH ' + JSON.stringify({ renderer: win.webContents.getOSProcessId() }));
    setTimeout(() => win.webContents.send('permission', { on: true, micId: '', speechModel: model }), 1500);
  });
  setTimeout(() => finish(5), 180000);
});
