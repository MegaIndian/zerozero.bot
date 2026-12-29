import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { authString } from './obs.ts';
import type { Settings } from './settings.ts';

export async function twitchLive(login: string) {
  if (!/^[\w]+$/.test(login)) throw Error('Invalid Twitch channel');
  const res = await fetch('https://gql.twitch.tv/gql', {
    method: 'POST', signal: AbortSignal.timeout(4000),
    headers: { 'Client-Id': 'kimne78kx3ncx6brgo4mv6wki5h1ko', 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: 'query($login: String!) { user(login: $login) { login stream { type } } }', variables: { login } }),
  });
  const body: any = await res.json();
  const user = body.data?.user;
  if (!res.ok || body.errors || user?.login !== login.toLowerCase()) throw Error('Unknown Twitch status');
  if (user.stream === null) return false;
  if (user.stream?.type?.toLowerCase() !== 'live') throw Error('Unknown Twitch stream');
  return true;
}

export async function youtubeLive(handle: string, tab = 'live') {
  if (!/^@[\w.-]+$/.test(handle)) throw Error('Invalid YouTube handle');
  const res = await fetch('https://www.youtube.com/' + handle + '/' + tab, {
    signal: AbortSignal.timeout(5000),
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+1; SOCS=CAI' },
  });
  const html = await res.text();
  if (!res.ok) throw Error('YouTube unavailable');
  const url = new URL(res.url);
  const canonical = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
  if (canonical?.startsWith('https://www.youtube.com/watch?v=') && tab === 'live' &&
      html.includes('"isLiveNow":true') && html.toLowerCase().includes('youtube.com/' + handle.toLowerCase())) return true;
  if (url.pathname !== '/' + handle + '/' + tab || !canonical?.match(/^https:\/\/www\.youtube\.com\/channel\/UC[\w-]{22}$/) ||
      !html.includes('"channelMetadataRenderer"') || !html.includes('"selected":true,"content":{"richGridRenderer"') ||
      !html.toLowerCase().includes('youtube.com/' + handle.toLowerCase()) ||
      /BADGE_STYLE_TYPE_LIVE_NOW|"style":"LIVE"|"isLiveNow":true|"isLive":true/.test(html)) throw Error('Unconfirmed YouTube status');
  return false;
}

// Read-only OBS v5 connection. Never enable OBS control or persist the authentication material.
export async function watchOutput(report: (active: boolean | null) => void) {
  const config = JSON.parse(await readFile(join(process.env.APPDATA!, 'obs-studio', 'plugin_config', 'obs-websocket', 'config.json'), 'utf8'));
  if (!config.server_enabled || !config.auth_required || !Number.isInteger(config.server_port)) throw Error('OBS not configured');
  const ws = new WebSocket('ws://127.0.0.1:' + config.server_port);
  let pending = true, closed = false, serial = 0, stopping = false;
  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    report(null);
    ws.close();
  };
  const poll = () => {
    pending = true;
    ws.send(JSON.stringify({ op: 6, d: { requestType: 'GetStreamStatus', requestId: String(++serial) } }));
  };
  const timer = setInterval(() => pending ? close() : poll(), 1500);
  ws.onerror = ws.onclose = close;
  ws.onmessage = ({ data }) => {
    if (closed) return;
    try {
      const { op, d } = JSON.parse(data);
      if (op === 0) {
        const { salt, challenge } = d.authentication;
        ws.send(JSON.stringify({ op: 1, d: { rpcVersion: 1, eventSubscriptions: 64, authentication: authString(config.server_password, salt, challenge) } }));
      } else if (op === 2) poll();
      else if (op === 5 && d.eventType === 'StreamStateChanged') {
        stopping = !['OBS_WEBSOCKET_OUTPUT_STARTED', 'OBS_WEBSOCKET_OUTPUT_RECONNECTED'].includes(d.eventData?.outputState);
        report(false);
        poll();
      } else if (op === 7 && d.requestId === String(serial)) {
        const s = d.responseData;
        if (!d.requestStatus.result || typeof s?.outputActive !== 'boolean' || s.outputReconnecting) return close();
        pending = false;
        report(s.outputActive && !stopping);
      }
    } catch { close(); }
  };
  return close;
}

export function streamGate(changed: () => void, confirm = async (s: Settings) => {
  if (await twitchLive(s.twitchChannel).catch(() => false)) return true;
  return youtubeLive(s.youtubeChannel);
}) {
  let generation = 0, validUntil = 0, busy = false, lastObs = 0, channels: Settings | null = null;
  const open = () => Date.now() < validUntil && Date.now() - lastObs < 3200;
  function reset() {
    generation++;
    const notify = validUntil !== 0;
    validUntil = lastObs = 0;
    busy = false;
    channels = null;
    if (notify) changed();
  }
  async function update(current: Settings | null) {
    if (current !== channels || Date.now() - lastObs >= 3200) reset();
    if (!current) return;
    channels = current;
    lastObs = Date.now();
    if (busy || validUntil - lastObs > 5500) return;
    busy = true;
    const id = generation;
    const start = Date.now();
    const live = await confirm(current).catch(() => false);
    if (generation !== id) return;
    busy = false;
    if (!live || Date.now() - start > 5200) return reset();
    validUntil = start + 10000;
    changed();
  }
  return { open, reset, update };
}
