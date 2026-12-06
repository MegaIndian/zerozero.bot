// HTTP routes for OBS, kept out of server.ts:
//   GET  /api/obs                     connection, scenes, sources, audio, hotkeys (never the password)
//   POST /api/obs/connect             {host, port, password} saves the connection and connects
//   POST /api/obs/disconnect
//   POST /api/obs/scene               {name} switches the live scene
//   POST /api/obs/source              {scene, source, visible} shows or hides a source
//   POST /api/obs/mute                {input} toggles mute
//   POST /api/obs/hotkeys/check       {combo, id?} what else uses that key combo
//   POST /api/obs/hotkeys/save        {id?, combo, action, target, useAnyway?}
//   POST /api/obs/hotkeys/delete      {id}
//   POST /api/obs/stage               {on, input} the MIC MUTED box on stage
//   POST /api/obs/deck/new-link       makes new Stream Deck links (the old ones stop working)
//   GET  /deck/<token>/scene?name=…            Stream Deck "Website" action (GET in background)
//   GET  /deck/<token>/mute?input=…            toggles mute
//   GET  /deck/<token>/source?name=…&scene=…&visible=toggle|show|hide
// POSTs need a same-origin JSON request (server.ts). The /deck links need the secret
// token in the address, and are refused when a web page in a browser sends them.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { baseDir } from './profiles.ts';
import { connectObs, disconnectObs, obsState, setMute, setSourceVisible, switchScene } from './obs.ts';
import { checkCombo, deleteHotkey, hotkeyStatus, listHotkeys, upsertHotkey } from './hotkeys.ts';
import { micBox, setMicBox } from './obs-stage.ts';

interface Helpers {
  allowedChange: boolean;
  readBody: () => Promise<string>;
  sendJson: (res: ServerResponse, status: number, body: unknown) => void;
}

// ---------- Stream Deck token ----------

const tokenFile = () => join(baseDir(), 'streamdeck.json');
let token = '';

async function deckToken(): Promise<string> {
  if (token) return token;
  try {
    const t = String(JSON.parse(await readFile(tokenFile(), 'utf8')).token ?? '');
    if (/^[a-f0-9]{32,}$/.test(t)) return (token = t);
  } catch {
    /* none yet */
  }
  return newDeckToken();
}

async function newDeckToken(): Promise<string> {
  token = randomBytes(16).toString('hex');
  await mkdir(baseDir(), { recursive: true });
  await writeFile(tokenFile(), JSON.stringify({ token }, null, 2), { encoding: 'utf8', mode: 0o600 });
  return token;
}

const sameToken = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

function sendText(res: ServerResponse, status: number, text: string) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
}

async function deck(req: IncomingMessage, res: ServerResponse, url: URL) {
  // A web page open in a browser sends Sec-Fetch-Site (cross-site, same-site); the Stream Deck,
  // curl and typing the address in yourself send none, or "none".
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return sendText(res, 403, 'Not allowed from a web page.');
  if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return sendText(res, 403, 'Not allowed from a web page.');
  if (req.method !== 'GET' && req.method !== 'POST') return sendText(res, 405, 'Use GET.');
  const [, , given = '', action = ''] = url.pathname.split('/');
  if (!sameToken(given, await deckToken())) return sendText(res, 403, 'Wrong link. Copy it again from zerozero.bot: OBS → Stream Deck.');
  const q = url.searchParams;
  try {
    switch (action) {
      case 'scene':
        return sendText(res, 200, `Switched to ${await switchScene(q.get('name'))}`);
      case 'mute': {
        const r = await setMute(q.get('input'));
        return sendText(res, 200, `${r.input} ${r.muted ? 'muted' : 'unmuted'}`);
      }
      case 'source': {
        const how = q.get('visible') ?? 'toggle';
        const visible = how === 'show' || how === 'true' ? true : how === 'hide' || how === 'false' ? false : undefined;
        const r = await setSourceVisible(q.get('name'), visible, q.get('scene') || undefined);
        return sendText(res, 200, `${r.source} ${r.visible ? 'shown' : 'hidden'} in ${r.scene}`);
      }
    }
    return sendText(res, 404, 'Unknown action. Use scene, mute or source.');
  } catch (err) {
    return sendText(res, 400, (err as Error).message);
  }
}

// ---------- the OBS window's API ----------

async function apiState() {
  return { ...obsState(), hotkeys: listHotkeys(), hotkeyStatus: hotkeyStatus(), micBox: micBox(), deckToken: await deckToken(), platform: process.platform };
}

/** Returns true when it handled the request. */
export async function handleObsRoutes(req: IncomingMessage, res: ServerResponse, url: URL, h: Helpers): Promise<boolean> {
  const path = url.pathname;
  if (path.startsWith('/deck/')) {
    await deck(req, res, url);
    return true;
  }
  if (path !== '/api/obs' && !path.startsWith('/api/obs/')) return false;
  if (path === '/api/obs' && req.method === 'GET') {
    h.sendJson(res, 200, await apiState());
    return true;
  }
  if (!h.allowedChange) {
    h.sendJson(res, 403, { error: 'Not allowed.' });
    return true;
  }
  let body: any;
  try {
    body = JSON.parse((await h.readBody()) || '{}');
  } catch {
    h.sendJson(res, 400, { error: 'Bad request.' });
    return true;
  }
  try {
    switch (path) {
      case '/api/obs/connect':
        await connectObs({ host: body.host, port: body.port, password: body.password });
        h.sendJson(res, 200, await apiState());
        return true;
      case '/api/obs/disconnect':
        await disconnectObs();
        h.sendJson(res, 200, await apiState());
        return true;
      case '/api/obs/scene':
        h.sendJson(res, 200, { scene: await switchScene(body.name) });
        return true;
      case '/api/obs/source':
        if (typeof body.visible !== 'boolean') throw new Error('Say whether to show or hide it.');
        h.sendJson(res, 200, await setSourceVisible(body.source, body.visible, body.scene));
        return true;
      case '/api/obs/mute':
        h.sendJson(res, 200, await setMute(body.input));
        return true;
      case '/api/obs/hotkeys/check':
        h.sendJson(res, 200, await checkCombo(body.combo, body.id ? String(body.id) : undefined));
        return true;
      case '/api/obs/hotkeys/save': {
        const r = await upsertHotkey(body);
        h.sendJson(res, r.conflicts ? 409 : 200, r.conflicts ? { conflicts: r.conflicts, note: r.note, error: 'OBS already uses this key combo.' } : { hotkey: r.hotkey, hotkeys: listHotkeys() });
        return true;
      }
      case '/api/obs/hotkeys/delete':
        await deleteHotkey(String(body.id ?? ''));
        h.sendJson(res, 200, { hotkeys: listHotkeys() });
        return true;
      case '/api/obs/stage':
        h.sendJson(res, 200, { micBox: await setMicBox(body) });
        return true;
      case '/api/obs/deck/new-link':
        await newDeckToken();
        h.sendJson(res, 200, await apiState());
        return true;
    }
  } catch (err) {
    h.sendJson(res, 400, { error: (err as Error).message });
    return true;
  }
  h.sendJson(res, 404, { error: 'Unknown request.' });
  return true;
}
