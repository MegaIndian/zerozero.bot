// Read-only sources. The server screens these messages but never lets them
// trigger bot replies or privileged controls. Local automation rules can
// count screened messages or show private notices. Hosts are fixed.
import { randomUUID } from 'node:crypto';
import type { ChatMessage, ChatSource, ConnectionState, Emit, MessagePart } from './types.ts';

const kickBase = 'https://kick.com/api/v2/channels/';
const tikFinity = 'ws://127.0.0.1:21213/';
const text = (s: unknown, limit = 100) => typeof s === 'string' ? s.trim().slice(0, limit) : '';
const id = (s: unknown) => typeof s === 'number' && Number.isSafeInteger(s) ? String(s) : text(s);
const timeOf = (value: unknown) => typeof value === 'string' ? Date.parse(value) : NaN;

export function kickSlug(input: string) {
  const match = input.trim().match(/^(?:(?:https?:\/\/)?(?:www\.)?kick\.com\/)?@?([a-z0-9_-]{1,64})\/?(?:[?#].*)?$/i);
  return match ? match[1].toLowerCase() : '';
}

function kickParts(message: string): MessagePart[] {
  const parts: MessagePart[] = [];
  let start = 0;
  for (const match of message.matchAll(/\[emote:(\d{1,20}):([^\]\r\n]{1,100})\]/g)) {
    if (match.index > start) parts.push({ type: 'text', text: message.slice(start, match.index) });
    parts.push({ type: 'emote', alt: match[2], url: 'https://files.kick.com/emotes/' + match[1] + '/fullsize' });
    start = match.index + match[0].length;
  }
  if (start < message.length) parts.push({ type: 'text', text: message.slice(start) });
  return parts;
}

export function kickMessage(raw: any): ChatMessage | null {
  const sender = raw?.sender;
  const user = text(sender?.username);
  const message = text(raw?.content, 4000);
  const time = timeOf(raw?.created_at);
  if (!user || !message || !id(raw.id) || !Number.isFinite(time) || !['message', 'reply'].includes(raw.type)) return null;
  const { color, badges } = sender.identity ?? {};
  const roles = new Map([['broadcaster', 'Streamer'], ['moderator', 'Mod'], ['subscriber', 'Sub'], ['vip', 'VIP'], ['verified', 'Verified']]);
  const result: ChatMessage = {
    type: 'chat', platform: 'kick', kind: 'message', time, user, userId: id(sender.id) || undefined,
    id: 'kick-' + id(raw.id), parts: kickParts(message),
    color: typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color : undefined,
    badges: Array.isArray(badges) ? badges.flatMap(b => roles.get(b?.type) ?? []) : [],
  };
  if (raw.type === 'reply') {
    try {
      const meta = typeof raw.metadata === 'string' ? JSON.parse(raw.metadata) : raw.metadata;
      const parent = id(meta?.original_message?.id);
      if (parent) result.reply = { parent: 'kick-' + parent, root: 'kick-' + parent, user: text(meta.original_sender?.username) };
    } catch { /* Still show the message if the reply context is unavailable. */ }
  }
  return result;
}

export function tikTokMessage(packet: any): ChatMessage | null {
  if (packet?.event !== 'chat') return null;
  const data = packet.data;
  const author = data?.user ?? data;
  const user = text(author?.uniqueId) || text(author?.nickname);
  const comment = text(data?.comment, 4000);
  if (!user || !comment) return null;
  const photo = text(author.profilePictureUrl ?? author.profilePicture?.urlList?.[0], 2048);
  return {
    type: 'chat', platform: 'tiktok', kind: 'message', time: Date.now(),
    id: 'tiktok-' + (id(data.msgId) || id(data.common?.msgId) || randomUUID()),
    user, userId: id(author.userId) || id(author.id) || undefined,
    avatarUrl: /^https:\/\/[\w-]+(?:\.[\w-]+)*\.(?:tiktokcdn|tiktokcdn-us|tiktokcdn-eu|tiktokv)\.com\//i.test(photo) ? photo : undefined,
    badges: [data.isModerator === true ? 'Mod' : '', data.isSubscriber === true ? 'Sub' : ''].filter(Boolean),
    parts: [{ type: 'text', text: comment }],
  };
}

function source(platform: 'kick' | 'tiktok', emit: Emit) {
  const seen = new Set<string>();
  const controller = new AbortController();
  const { signal } = controller;
  let timer: NodeJS.Timeout;
  let last = '';
  function status(state: ConnectionState, detail: string) {
    if (signal.aborted || last === state + detail) return;
    last = state + detail;
    emit({ type: 'status', platform, state, detail });
  }
  function deliver(message: ChatMessage | null) {
    if (signal.aborted || !message || seen.has(message.id)) return;
    seen.add(message.id);
    if (seen.size > 2000) seen.delete(seen.values().next().value!);
    emit(message);
  }
  function later(run: () => void, delay: number) {
    if (!signal.aborted) timer = setTimeout(run, delay);
  }
  function stop() {
    controller.abort();
    clearTimeout(timer);
  }
  return { signal, seen, status, deliver, later, stop };
}

function startKick(input: string, emit: Emit): ChatSource {
  const { status, signal, deliver, seen, later, stop } = source('kick', emit);
  const slug = kickSlug(input);
  if (!slug) {
    status(input ? 'error' : 'off', input ? 'Use a Kick channel name or kick.com link.' : 'off');
    return { stop };
  }
  let room = '';
  let backoff = 15000;
  let since = Date.now() - 30000;
  async function get(path: string) {
    const res = await fetch(kickBase + path, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]), redirect: 'error',
    });
    if (!res.ok) {
      if (res.status === 404) room = '';
      if (res.status === 429) backoff = 120000;
      throw new Error('Kick unavailable');
    }
    return res.json();
  }
  async function poll() {
    try {
      if (!room) {
        const channel = await get(slug);
        // The /channels/:id/messages route expects the channel ID. The
        // separate chatroom ID can silently return an empty or different feed.
        room = id(channel?.id);
        if (!/^\d{1,20}$/.test(room)) {
          room = '';
          throw new Error('No chat room');
        }
      }
      // Kick serves newest first and caches the page for ten seconds. Follow
      // cursors during bursts, with a hard limit on catch-up after an outage.
      const batch: ChatMessage[] = [];
      let cursor = '';
      for (let page = 0; page < 6 && !signal.aborted; page++) {
        const { data } = await get(room + '/messages' + (cursor ? '?cursor=' + cursor : ''));
        if (!Array.isArray(data?.messages)) throw new Error('No messages');
        let caughtUp = false;
        for (const raw of data.messages) {
          if (id(raw?.chat_id) !== room) continue;
          const message = kickMessage(raw);
          if (!message) continue;
          if (message.time < since || seen.has(message.id)) caughtUp = true;
          else batch.push(message);
        }
        cursor = id(data.cursor);
        if (caughtUp || !data.messages.length || !/^\d{1,24}$/.test(cursor)) break;
      }
      status('connected', '#' + slug + ' · read only');
      for (const message of batch.reverse()) {
        deliver(message);
        since = Math.max(since, message.time);
      }
      backoff = 15000;
      later(poll, 10000);
    } catch {
      status('waiting', 'Check your Kick channel. Retrying…');
      later(poll, backoff);
      backoff = Math.min(backoff * 2, 120000);
    }
  }
  status('connecting', '#' + slug);
  void poll();
  return { stop };
}

function startTikTok(on: boolean, emit: Emit): ChatSource {
  const { status, signal, deliver, later, stop } = source('tiktok', emit);
  let socket: WebSocket;
  function connect() {
    socket = new WebSocket(tikFinity);
    socket.addEventListener('open', () => status('connected', 'TikFinity · read only'));
    socket.addEventListener('message', e => {
      if (typeof e.data !== 'string' || e.data.length > 250000) return;
      let packet;
      try { packet = JSON.parse(e.data); } catch { return; }
      deliver(tikTokMessage(packet));
    });
    socket.addEventListener('error', () => socket.close());
    socket.addEventListener('close', () => {
      status('waiting', 'Connect TikFinity Desktop to your LIVE. Retrying…');
      later(connect, 10000);
    });
  }
  if (on) {
    status('connecting', 'TikFinity');
    signal.addEventListener('abort', () => socket.close(), { once: true });
    connect();
  } else status('off', 'off');
  return { stop };
}

export function startExtraChat(settings: { kickChannel?: string; tiktokChannel?: string }, emit: Emit): ChatSource[] {
  return [startKick(settings.kickChannel ?? '', emit), startTikTok(settings.tiktokChannel === 'tikfinity', emit)];
}
