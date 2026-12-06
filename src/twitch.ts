// Twitch chat, read-only, with no login: Twitch allows anonymous "justinfan"
// connections to read any public channel's chat over its WebSocket chat server.
// Sending messages will need a login later (EventSub + Send Chat Message API).
import type { ChatSource, Emit, MessagePart } from './types.ts';

const CHAT_URL = 'wss://irc-ws.chat.twitch.tv:443';

export function normalizeTwitchChannel(input: string): string {
  let s = input.trim();
  const m = s.match(/twitch\.tv\/([A-Za-z0-9_]+)/i);
  if (m) s = m[1];
  return s.replace(/^[#@]/, '').toLowerCase();
}

function parseTags(raw: string): Record<string, string> {
  const tags: Record<string, string> = {};
  for (const pair of raw.split(';')) {
    const i = pair.indexOf('=');
    const key = i === -1 ? pair : pair.slice(0, i);
    const value = i === -1 ? '' : pair.slice(i + 1);
    tags[key] = value
      .replace(/\\s/g, ' ')
      .replace(/\\:/g, ';')
      .replace(/\\\\/g, '\\');
  }
  return tags;
}

/** Splits a message into text and emote images using Twitch's `emotes` tag. */
function buildParts(text: string, emoteTag: string | undefined): MessagePart[] {
  if (!emoteTag) return [{ type: 'text', text }];
  const chars = Array.from(text); // Twitch positions count code points, not UTF-16 units
  const spots: { start: number; end: number; id: string }[] = [];
  for (const group of emoteTag.split('/')) {
    const [id, ranges] = group.split(':');
    if (!id || !ranges) continue;
    for (const range of ranges.split(',')) {
      const [a, b] = range.split('-').map(Number);
      if (Number.isFinite(a) && Number.isFinite(b)) spots.push({ start: a, end: b, id });
    }
  }
  spots.sort((x, y) => x.start - y.start);
  const parts: MessagePart[] = [];
  let pos = 0;
  for (const s of spots) {
    if (s.start > pos) parts.push({ type: 'text', text: chars.slice(pos, s.start).join('') });
    parts.push({
      type: 'emote',
      url: `https://static-cdn.jtvnw.net/emoticons/v2/${s.id}/default/dark/1.0`,
      alt: chars.slice(s.start, s.end + 1).join(''),
    });
    pos = s.end + 1;
  }
  if (pos < chars.length) parts.push({ type: 'text', text: chars.slice(pos).join('') });
  return parts;
}

function badgeNames(raw: string | undefined): string[] {
  if (!raw) return [];
  const names: Record<string, string> = {
    broadcaster: 'Streamer',
    moderator: 'Mod',
    vip: 'VIP',
    subscriber: 'Sub',
    founder: 'Founder',
    partner: 'Verified',
  };
  return raw
    .split(',')
    .map((b) => names[b.split('/')[0]])
    .filter((b): b is string => Boolean(b));
}

export function startTwitch(channelInput: string, emit: Emit): ChatSource {
  const channel = normalizeTwitchChannel(channelInput);
  let ws: WebSocket | undefined;
  let stopped = false;
  let retryDelay = 2000;
  let retryTimer: NodeJS.Timeout | undefined;

  const status = (state: 'connecting' | 'connected' | 'error', detail: string) =>
    emit({ type: 'status', platform: 'twitch', state, detail });

  const handleLine = (line: string) => {
    if (line.startsWith('PING')) {
      ws?.send(line.replace('PING', 'PONG'));
      return;
    }
    let rest = line;
    let tags: Record<string, string> = {};
    if (rest.startsWith('@')) {
      const sp = rest.indexOf(' ');
      tags = parseTags(rest.slice(1, sp));
      rest = rest.slice(sp + 1);
    }
    const m = rest.match(/^:([^!\s]+)(?:!\S+)? (\S+) ?(?:#\S+)? ?:?(.*)$/);
    if (!m) return;
    const [, nick, command, body] = m;
    if (command === 'JOIN') {
      retryDelay = 2000;
      status('connected', `#${channel}`);
    } else if (command === 'PRIVMSG') {
      let text = body;
      // /me messages arrive wrapped in \x01ACTION ... \x01
      if (text.startsWith('\u0001ACTION ') && text.endsWith('\u0001')) text = text.slice(8, -1);
      const bits = Number(tags.bits ?? 0);
      emit({
        type: 'chat',
        platform: 'twitch',
        id: tags.id || `${Date.now()}-${Math.random()}`,
        user: tags['display-name'] || nick,
        color: tags.color || undefined,
        badges: badgeNames(tags.badges),
        parts: buildParts(text, tags.emotes),
        time: Number(tags['tmi-sent-ts']) || Date.now(),
        kind: bits > 0 ? 'highlight' : 'message',
        amount: bits > 0 ? `${bits} bits` : undefined,
      });
    } else if (command === 'USERNOTICE') {
      // Subs, resubs, gifts and raids. system-msg says what happened.
      const what = tags['system-msg'];
      if (!what) return;
      const parts: MessagePart[] = [{ type: 'text', text: what }];
      if (body) parts.push({ type: 'text', text: ` — ${body}` });
      emit({
        type: 'chat',
        platform: 'twitch',
        id: tags.id || `${Date.now()}-${Math.random()}`,
        user: tags['display-name'] || tags.login || 'Twitch',
        color: tags.color || undefined,
        badges: badgeNames(tags.badges),
        parts,
        time: Number(tags['tmi-sent-ts']) || Date.now(),
        kind: 'highlight',
      });
    } else if (command === 'RECONNECT') {
      ws?.close();
    } else if (command === 'NOTICE' && /login|authentication/i.test(body)) {
      status('error', body);
    }
  };

  const connect = () => {
    if (stopped) return;
    status('connecting', `#${channel}`);
    ws = new WebSocket(CHAT_URL);
    ws.addEventListener('open', () => {
      const nick = `justinfan${Math.floor(10000 + Math.random() * 89999)}`;
      ws!.send('CAP REQ :twitch.tv/tags twitch.tv/commands');
      ws!.send('PASS SCHMOOPIIE');
      ws!.send(`NICK ${nick}`);
      ws!.send(`JOIN #${channel}`);
    });
    ws.addEventListener('message', (ev) => {
      for (const line of String(ev.data).split('\r\n')) if (line) handleLine(line);
    });
    ws.addEventListener('close', () => {
      if (stopped) return;
      status('connecting', `lost connection, retrying in ${Math.round(retryDelay / 1000)} s`);
      retryTimer = setTimeout(connect, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 60000);
    });
    ws.addEventListener('error', () => {
      /* close follows, which retries */
    });
  };

  if (!channel) {
    emit({ type: 'status', platform: 'twitch', state: 'off', detail: 'no channel set' });
    return { stop() {} };
  }
  connect();
  return {
    stop() {
      stopped = true;
      clearTimeout(retryTimer);
      ws?.close();
    },
  };
}
