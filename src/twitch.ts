import type { Broadcast } from './viewer-list.ts';
// Twitch chat, read-only, with no login: Twitch allows anonymous "justinfan"
// connections to read any public channel's chat over its WebSocket chat server.
// Sending messages will need a login later (EventSub + Send Chat Message API).
import { VIEWER_POLL_MS, type ChatSource, type Emit, type MessagePart, type SourceOptions, type StreamEvent } from './types.ts';
import { helix, signedInUser } from './twitch-auth.ts';
import { loadTwitchBadges, twitchBadgeIcons } from './twitch-badges.ts';
import { addActivity, twitchTier } from './activity.ts';

const CHAT_URL = 'wss://irc-ws.chat.twitch.tv:443';

// Viewer count: the official API when you're signed in to Twitch; otherwise the
// public GraphQL endpoint and client ID the Twitch website itself uses.
const GQL_URL = 'https://gql.twitch.tv/gql';
const WEB_CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';

let live: { owner: string; stream: string; channel: string; since: number; checked: number } | undefined;

export function liveStream(channel: string, spokenAt: number) {
  if (live && live.channel === channel && live.owner === signedInUser()?.userId &&
      spokenAt >= live.since && Date.now() - live.checked < VIEWER_POLL_MS * 2) return live.stream;
}

async function fetchTwitchViewers(channel: string) {
  // Signed in to Twitch: use the official API (any channel, no extra permission needed).
  if (signedInUser()) {
    try {
      const data = await helix('GET', `/streams?user_login=${encodeURIComponent(channel)}`);
      const count = data?.data?.[0]?.viewer_count;
      const stream = data?.data?.[0];
      const broadcast = Array.isArray(data?.data) && !data.data.length ? null :
        typeof count === 'number' && stream?.id && stream.user_id && stream.user_login === channel &&
        Number.isFinite(Date.parse(stream.started_at))
          ? { stream: stream.id, since: Date.parse(stream.started_at), owner: stream.user_id } : undefined;
      return { count: typeof count === 'number' ? count : null, stream, broadcast };
    } catch {
      /* fall back to the no-login route below */
    }
  }
  const res = await fetch(GQL_URL, {
    method: 'POST',
    headers: { 'Client-Id': WEB_CLIENT_ID, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: 'query($login: String!) { user(login: $login) { id stream { id createdAt viewersCount } } }',
      variables: { login: channel },
    }),
  });
  if (!res.ok) throw new Error(`Twitch answered ${res.status}`);
  const data: any = await res.json();
  const count = data?.data?.user?.stream?.viewersCount;
  const user = data?.data?.user;
  const broadcast = user?.stream === null && !data.errors ? null :
    typeof count === 'number' && user?.id && user.stream.id && Number.isFinite(Date.parse(user.stream.createdAt))
      ? { stream: user.stream.id, since: Date.parse(user.stream.createdAt), owner: user.id } : undefined;
  return { count: typeof count === 'number' ? count : null, stream: null, broadcast };
}

export function normalizeTwitchChannel(input: string): string {
  let s = input.trim();
  const m = s.match(/twitch\.tv\/([A-Za-z0-9_]+)/i);
  if (m) s = m[1];
  return s.replace(/^[#@]/, '').toLowerCase();
}

// Keep the profile's explicit choice separate from the current sign-in.
export function chatChannel(choice: string, login?: string) {
  return choice.trim() || login?.trim() || '';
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

/** Turns a USERNOTICE into an alert event. Gifts that are part of a gift bomb are skipped (the bomb itself counts). */
export function noticeEvent(tags: Record<string, string>): StreamEvent | undefined {
  const n = (k: string) => Number(tags[k]) || undefined;
  switch (tags['msg-id']) {
    case 'sub':
      return { type: 'sub', amount: n('msg-param-cumulative-months') ?? 1 };
    case 'resub':
      return { type: 'resub', amount: n('msg-param-cumulative-months') };
    case 'subgift':
      if (tags['msg-param-community-gift-id']) return undefined; // one of a gift bomb's subs
      return { type: 'gift', amount: 1 };
    case 'submysterygift':
      return { type: 'gift', amount: n('msg-param-mass-gift-count') ?? 1 };
    case 'raid':
      return { type: 'raid', amount: n('msg-param-viewerCount') };
    default:
      return undefined;
  }
}

/** A sub notice gives the plan directly. A gift plan belongs to its recipient.
 * Normal Twitch subscriber badge versions encode tier and months separately. */
export function chatSubTier(tags: Record<string,string>): 1 | 2 | 3 | undefined {
  if (tags['msg-id'] === 'sub' || tags['msg-id'] === 'resub') {
    const plan = tags['msg-param-sub-plan'];
    if (plan === 'Prime' || plan === '1000') return 1;
    if (plan === '2000') return 2;
    if (plan === '3000') return 3;
  }
  const version = tags.badges?.match(/(?:^|,)subscriber\/(\d{1,4})(?:,|$)/)?.[1];
  if (!version) return;
  if (version.length < 4 || version.startsWith('1')) return 1;
  if (version.startsWith('2')) return 2;
  if (version.startsWith('3')) return 3;
}

function badgeNames(raw: string | undefined): string[] {
  if (!raw) return [];
  const names: Record<string, string> = {
    broadcaster: 'Streamer',
    moderator: 'Mod',
    lead_moderator: 'Mod', // shown instead of "moderator", not next to it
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

/** Shared Chat: events from the partner channel arrive too; only keep this channel's own. */
function fromOtherChannel(tags: Record<string, string>): boolean {
  return Boolean(tags['source-room-id'] && tags['room-id'] && tags['source-room-id'] !== tags['room-id']);
}

const num = (v: string | undefined) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

/** Turns a sub, gift or raid notice into an Activity row. */
export function recordUserNotice(tags: Record<string, string>, body: string): void {
  const id = tags['msg-id'];
  const who = tags['display-name'] || tags.login || 'Someone';
  const anonymous = /^anon/.test(id ?? '') || tags.login === 'ananonymousgifter';
  const base = {
    platform: 'twitch' as const,
    id: `twitch-${tags.id || `${Date.now()}-${Math.random()}`}`,
    time: Number(tags['tmi-sent-ts']) || Date.now(),
    tier: twitchTier(tags['msg-param-sub-plan']),
  };
  switch (id) {
    case 'sub':
      return void addActivity({ ...base, kind: 'sub', user: who, months: num(tags['msg-param-cumulative-months']), message: body || undefined });
    case 'resub':
      return void addActivity({ ...base, kind: 'resub', user: who, months: num(tags['msg-param-cumulative-months']), message: body || undefined });
    case 'subgift':
    case 'anonsubgift':
      return void addActivity({
        ...base,
        kind: 'gift',
        user: anonymous ? 'Anonymous' : who,
        anonymous: anonymous || undefined,
        recipient: tags['msg-param-recipient-display-name'] || tags['msg-param-recipient-user-name'],
        months: num(tags['msg-param-gift-months']),
        fromBomb: tags['msg-param-community-gift-id'] ? true : undefined,
      });
    case 'submysterygift':
    case 'anonsubmysterygift':
      return void addActivity({
        ...base,
        kind: 'gift-bomb',
        user: anonymous ? 'Anonymous' : who,
        anonymous: anonymous || undefined,
        count: num(tags['msg-param-mass-gift-count']),
      });
    case 'giftpaidupgrade':
    case 'anongiftpaidupgrade':
    case 'primepaidupgrade':
      return void addActivity({
        ...base,
        kind: 'gift-upgrade',
        user: who,
        tier: id === 'primepaidupgrade' ? 'Prime → paid' : base.tier,
        recipient: tags['msg-param-sender-name'] || undefined, // who first gifted it
      });
    case 'raid':
      return void addActivity({
        ...base,
        kind: 'raid',
        tier: undefined,
        user: tags['msg-param-displayName'] || who,
        count: num(tags['msg-param-viewerCount']),
      });
  }
}

export function startTwitch(channelInput: string, emit: (event: Parameters<Emit>[0], login?: string) => void, { chatOnly = false }: SourceOptions = {},
  confirm?: (stream: string | undefined, checked: number, since?: number) => void,
  audience?: { confirm: (b: Broadcast | null | undefined, at: number) => void;
    message: (m: { login: string; name: string; id: string; t: number; uid?: string }) => void }): ChatSource {
  const channel = normalizeTwitchChannel(channelInput);
  let ws: WebSocket | undefined;
  let stopped = false;
  let retryDelay = 2000;
  let retryTimer: NodeJS.Timeout | undefined;
  let joinTimer: NodeJS.Timeout | undefined;
  let joined = false;
  function ready() {
    if (joined) return;
    joined = true;
    clearTimeout(joinTimer);
    retryDelay = 2000;
    status('connected', '#' + channel);
    loadTwitchBadges(channel).catch((err) => console.warn('Twitch badges:', err.message));
  }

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
    if (['JOIN', 'ROOMSTATE', '366', 'PRIVMSG'].includes(command)) {
      const room = rest.match(/ #([^\s]+)/)?.[1];
      if (room?.toLowerCase() !== channel) return;
      ready();
    }
    if (command === 'PRIVMSG') {
      let text = body;
      // /me messages arrive wrapped in \x01ACTION ... \x01
      if (text.startsWith('\u0001ACTION ') && text.endsWith('\u0001')) text = text.slice(8, -1);
      const bits = Number(tags.bits ?? 0);
      if (bits > 0 && !chatOnly && !fromOtherChannel(tags)) {
        addActivity({
          platform: 'twitch',
          kind: 'cheer',
          id: `twitch-cheer-${tags.id || Date.now()}`,
          user: tags['display-name'] || nick,
          amount: `${bits} bits`,
          message: text.replace(/(^|\s)[A-Za-z]+\d+(?=\s|$)/g, ' ').trim() || undefined,
          time,
        });
      }
      const id = tags.id || `${Date.now()}-${Math.random()}`;
      const time = Number(tags['tmi-sent-ts']) || Date.now();
      if (!chatOnly && !fromOtherChannel(tags)) {
        audience?.message({ id, t: time, uid: tags['user-id'], login: nick.toLowerCase(), name: tags['display-name'] || nick });
      }
      emit({
        type: 'chat',
        platform: 'twitch',
        id,
        user: tags['display-name'] || nick,
        userId: tags['user-id'] || undefined,
        firstMessage: tags['first-msg'] === '1' || undefined,
        reply: tags['reply-parent-msg-id'] ? {
          parent: tags['reply-parent-msg-id'],
          root: tags['reply-thread-parent-msg-id'] || tags['reply-parent-msg-id'],
          user: tags['reply-parent-display-name'] || tags['reply-parent-user-login'] || '',
        } : undefined,
        color: tags.color || undefined,
        badges: badgeNames(tags.badges),
        subTier: chatSubTier(tags),
        badgeIcons: twitchBadgeIcons(channel, tags.badges, tags['badge-info']),
        parts: buildParts(text, tags.emotes),
        time,
        kind: bits > 0 ? 'highlight' : 'message',
        amount: bits > 0 ? `${bits} bits` : undefined,
        event: bits > 0 ? { type: 'bits', amount: bits } : undefined,
        rewardId: tags['custom-reward-id'] || undefined,
        sourceId: tags['source-id'] || undefined,
        otherChannel: fromOtherChannel(tags) || undefined,
      }, nick.toLowerCase());
    } else if (command === 'USERNOTICE') {
      // Subs, resubs, gifts and raids. system-msg says what happened.
      if (!chatOnly && !fromOtherChannel(tags)) recordUserNotice(tags, body);
      const what = tags['system-msg'];
      if (!what) return;
      const parts: MessagePart[] = [{ type: 'text', text: what }];
      if (body) parts.push({ type: 'text', text: ` — ${body}` });
      emit({
        type: 'chat',
        platform: 'twitch',
        id: tags.id || `${Date.now()}-${Math.random()}`,
        user: tags['display-name'] || tags.login || 'Twitch',
        userId: tags['user-id'] || undefined,
        color: tags.color || undefined,
        badges: badgeNames(tags.badges),
        subTier: chatSubTier(tags),
        badgeIcons: twitchBadgeIcons(channel, tags.badges, tags['badge-info']),
        parts,
        time: Number(tags['tmi-sent-ts']) || Date.now(),
        kind: 'highlight',
        event: noticeEvent(tags),
        sourceId: tags['source-id'] || undefined,
        otherChannel: fromOtherChannel(tags) || undefined,
      });
    } else if (command === 'CLEARCHAT') {
      // A timeout or ban (from this app, another mod, or Twitch itself), or /clear with no user.
      const target = tags['target-user-id'];
      const seconds = Number(tags['ban-duration']) || undefined;
      emit({
        type: 'moderation',
        platform: 'twitch',
        action: !target ? 'clear' : seconds ? 'timeout' : 'ban',
        userId: target || undefined,
        seconds,
        by: 'platform',
      });
      // A ban (no ban-duration) or a timeout of one viewer; without a name it's "chat cleared".
      if (body && !chatOnly && !fromOtherChannel(tags)) {
        const duration = Number(tags['ban-duration']);
        const time = Number(tags['tmi-sent-ts']) || Date.now();
        addActivity({
          platform: 'twitch',
          kind: tags['ban-duration'] ? 'timeout' : 'ban',
          id: `twitch-clear-${tags['target-user-id'] || body}-${time}`,
          user: body.trim(),
          userId: target || undefined,
          channel,
          duration: Number.isFinite(duration) && duration > 0 ? duration : undefined,
          time,
        });
      }
    } else if (command === 'CLEARMSG') {
      if (tags['target-msg-id']) {
        emit({ type: 'moderation', platform: 'twitch', action: 'delete', messageId: tags['target-msg-id'], by: 'platform' });
      }
    } else if (command === 'RECONNECT') {
      ws?.close();
    } else if (command === 'NOTICE' && (!joined || /login|authentication/i.test(body))) {
      status('error', body || 'Cannot join Twitch chat.');
      ws?.close();
    }
  };

  const connect = () => {
    if (stopped) return;
    status('connecting', `#${channel}`);
    joined = false;
    const socket = ws = new WebSocket(CHAT_URL);
    joinTimer = setTimeout(() => {
      if (!stopped && ws === socket && !joined) socket.close();
    }, 20000);
    socket.addEventListener('open', () => {
      if (stopped || ws !== socket) return;
      const nick = `justinfan${Math.floor(10000 + Math.random() * 89999)}`;
      ws!.send('CAP REQ :twitch.tv/tags twitch.tv/commands');
      ws!.send('PASS SCHMOOPIIE');
      ws!.send(`NICK ${nick}`);
      ws!.send(`JOIN #${channel}`);
    });
    socket.addEventListener('message', (ev) => {
      if (stopped || ws !== socket) return;
      for (const line of String(ev.data).split('\r\n')) if (line) handleLine(line);
    });
    socket.addEventListener('close', () => {
      if (stopped || ws !== socket) return;
      clearTimeout(joinTimer);
      ws = undefined;
      status('error', `lost connection, retrying in ${Math.round(retryDelay / 1000)} s`);
      retryTimer = setTimeout(connect, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 60000);
    });
    socket.addEventListener('error', () => {
      /* close follows, which retries */
    });
  };

  if (!channel) {
    emit({ type: 'status', platform: 'twitch', state: 'off', detail: 'no channel set' });
    return { stop() {} };
  }
  connect();

  let lastCount: number | null | undefined;
  const pollViewers = async () => {
    try {
      const checked = Date.now();
      const { count, stream, broadcast } = await fetchTwitchViewers(channel);
      if (stopped || (live && checked < live.checked)) return;
      live = count !== null && stream?.id && stream.user_id === signedInUser()?.userId && stream.user_login === channel
        ? { channel, owner: stream.user_id, stream: stream.id, since: Date.parse(stream.started_at), checked } : undefined;
      audience?.confirm(broadcast, checked);
      confirm?.(live?.stream, checked);
      lastCount = count;
      emit({ type: 'viewers', platform: 'twitch', count });
    } catch {
      if (!stopped) audience?.confirm(undefined, Date.now());
      // Keep showing the last number on a one-off network hiccup.
      if (!stopped && lastCount === undefined) emit({ type: 'viewers', platform: 'twitch', count: null });
    }
  };
  if (!chatOnly) pollViewers();
  const viewerTimer = chatOnly ? undefined : setInterval(pollViewers, VIEWER_POLL_MS);

  return {
    stop() {
      stopped = true;
      clearTimeout(retryTimer);
      clearTimeout(joinTimer);
      if (!chatOnly) { live = undefined; confirm?.(undefined, Date.now()); }
      clearInterval(viewerTimer);
      ws?.close();
    },
  };
}
