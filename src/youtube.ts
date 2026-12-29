// YouTube live chat, read-only, with no API key or Google login.
// It reads the same public chat feed the YouTube website's chat box uses
// (like other open-source chat readers do). This avoids the official API's
// Google Cloud project setup and its 10,000-unit daily quota. If YouTube
// changes its website, this file is the one place to fix.
import { VIEWER_POLL_MS, type ChatSource, type BadgeIcon, type Emit, type MessagePart, type SourceOptions } from './types.ts';
import { addActivity } from './activity.ts';

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
  // Skips the cookie-consent page some regions get.
  Cookie: 'CONSENT=YES+1; SOCS=CAI',
};

const NOT_LIVE_RETRY_MS = 60_000;

/** Turns what the user typed into the page that shows the current live stream. */
export function youtubeLiveUrl(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  const video = s.match(/(?:v=|youtu\.be\/|\/live\/|\/shorts\/)([\w-]{11})/);
  if (video) return `https://www.youtube.com/watch?v=${video[1]}`;
  if (/^[\w-]{11}$/.test(s) && !s.startsWith('@')) return `https://www.youtube.com/watch?v=${s}`;
  const channelId = s.match(/(UC[\w-]{22})/);
  if (channelId) return `https://www.youtube.com/channel/${channelId[1]}/live`;
  const handle = s.match(/@([\w.\-]+)/) ?? s.match(/^([\w.\-]+)$/);
  if (handle) return `https://www.youtube.com/@${handle[1]}/live`;
  return null;
}

async function getText(url: string): Promise<string> {
  const res = await fetch(url, { headers: HEADERS, redirect: 'follow' });
  if (!res.ok) throw new Error(`YouTube answered ${res.status}`);
  return res.text();
}

/** Finds the video ID of the channel's current (or upcoming) stream, or null if none. */
async function findVideoId(liveUrl: string): Promise<string | null> {
  const direct = liveUrl.match(/watch\?v=([\w-]{11})/);
  if (direct) return direct[1];
  const html = await getText(liveUrl);
  const canonical = html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})"/);
  return canonical ? canonical[1] : null;
}

interface ChatSession {
  apiKey?: string;
  clientVersion: string;
  continuation: string;
}

async function openChat(videoId: string): Promise<ChatSession | null> {
  const html = await getText(`https://www.youtube.com/live_chat?is_popout=1&v=${videoId}`);
  const continuation = html.match(/"continuation":"([^"]+)"/)?.[1];
  if (!continuation) return null; // chat is off, or the stream has no live chat
  return {
    apiKey: html.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1],
    clientVersion: html.match(/"INNERTUBE_CONTEXT_CLIENT_VERSION":"([^"]+)"/)?.[1] ?? '2.20241201.00.00',
    continuation,
  };
}

/** "Watching now" count, from the same feed the YouTube watch page refreshes. */
async function fetchYouTubeViewers(videoId: string, clientVersion: string): Promise<number | null> {
  const res = await fetch('https://www.youtube.com/youtubei/v1/updated_metadata?prettyPrint=false', {
    method: 'POST',
    headers: { ...HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      context: { client: { clientName: 'WEB', clientVersion, hl: 'en', gl: 'US' } },
      videoId,
    }),
  });
  if (!res.ok) throw new Error(`YouTube answered ${res.status}`);
  const data: any = await res.json();
  for (const action of data?.actions ?? []) {
    const r = action.updateViewershipAction?.viewCount?.videoViewCountRenderer;
    if (!r) continue;
    if (r.isLive === false) return null;
    const raw = r.originalViewCount ?? simple(r.viewCount).replace(/[^\d]/g, '');
    const n = Number(raw);
    return raw !== '' && Number.isFinite(n) ? n : null;
  }
  return null;
}

type Run = {
  text?: string;
  emoji?: { image?: { thumbnails?: { url: string }[] }; shortcuts?: string[]; emojiId?: string; isCustomEmoji?: boolean };
};

function runsToParts(runs: Run[] | undefined): MessagePart[] {
  const parts: MessagePart[] = [];
  for (const r of runs ?? []) {
    if (r.text !== undefined) parts.push({ type: 'text', text: r.text });
    else if (r.emoji) {
      const url = r.emoji.image?.thumbnails?.at(-1)?.url;
      const alt = r.emoji.shortcuts?.[0] ?? r.emoji.emojiId ?? '';
      // Standard emoji use the character itself as their ID, so show it as text;
      // channel emotes (isCustomEmoji) are images.
      if (r.emoji.isCustomEmoji && url) parts.push({ type: 'emote', url, alt });
      else parts.push({ type: 'text', text: r.emoji.emojiId ?? alt });
    }
  }
  return parts;
}

/**
 * "$5.00" -> 5, "¥1,000" -> 1000, "€1.000,50" -> 1000.5, "Rp 50.000" -> 50000.
 * The last separator is a decimal point only when 1 or 2 digits follow it; all others group thousands.
 */
export function moneyValue(text: string): number | undefined {
  // Dots at either end belong to the currency ("Rs.50", "50 Kč."), not the number.
  const s = text.replace(/[^\d.,]/g, '').replace(/^[.,]+|[.,]+$/g, '');
  if (!s) return undefined;
  const [, whole, cents = '0'] = s.match(/^(.*?)(?:[.,](\d{1,2}))?$/)!;
  return Number(`${whole.replace(/[.,]/g, '')}.${cents}`);
}

function simple(t: any): string {
  if (!t) return '';
  if (typeof t.simpleText === 'string') return t.simpleText;
  return (t.runs ?? []).map((r: Run) => r.text ?? '').join('');
}

function badges(item: any): string[] {
  const out: string[] = [];
  for (const b of item.authorBadges ?? []) {
    const r = b.liveChatAuthorBadgeRenderer;
    const icon = r?.icon?.iconType;
    if (icon === 'OWNER') out.push('Streamer');
    else if (icon === 'MODERATOR') out.push('Mod');
    else if (icon === 'VERIFIED') out.push('Verified');
    else if (r?.customThumbnail) out.push('Member');
  }
  return out;
}

/** Channel membership badge pictures (owner, mod and verified come without one; public/app.js draws them as role icons). */
function badgeIcons(item: any): BadgeIcon[] {
  const out: BadgeIcon[] = [];
  for (const b of item.authorBadges ?? []) {
    const r = b.liveChatAuthorBadgeRenderer;
    const url = r?.customThumbnail?.thumbnails?.at(-1)?.url;
    if (url) out.push({ id: 'member', title: r.tooltip || r.accessibility?.accessibilityData?.label || 'Member', url });
  }
  return out;
}

const usecToMs = (v: unknown) => (v ? Math.floor(Number(v) / 1000) : Date.now());
const textOf = (parts: MessagePart[]) => parts.map((p) => (p.type === 'text' ? p.text : p.alt)).join('').trim();

/** "Member for 1 year, 2 months" / "Member for 6 months" -> months. */
function monthsFrom(text: string): number | undefined {
  const y = Number(text.match(/(\d+)\s*year/i)?.[1] ?? 0);
  const m = Number(text.match(/(\d+)\s*month/i)?.[1] ?? 0);
  return y || m ? y * 12 + m : undefined;
}

/** Memberships, gifted memberships and Super Chats as Activity rows. */
export function recordYouTubeItem(item: any): void {
  const member = item.liveChatMembershipItemRenderer;
  const paid = item.liveChatPaidMessageRenderer;
  const sticker = item.liveChatPaidStickerRenderer;
  const giftBuy = item.liveChatSponsorshipsGiftPurchaseAnnouncementRenderer;
  const giftGot = item.liveChatSponsorshipsGiftRedemptionAnnouncementRenderer;
  if (member) {
    const primary = simple(member.headerPrimaryText);
    const sub = simple(member.headerSubtext);
    const milestone = /member for/i.test(primary);
    const message = textOf(runsToParts(member.message?.runs));
    addActivity({
      platform: 'youtube',
      kind: milestone ? 'resub' : 'sub',
      id: `youtube-${member.id}`,
      user: simple(member.authorName).replace(/^@/, '') || 'YouTube',
      tier: (milestone ? sub : sub.match(/welcome to (.+?)!?$/i)?.[1]) || undefined,
      months: milestone ? monthsFrom(primary) : undefined,
      message: message || undefined,
      time: usecToMs(member.timestampUsec),
    });
  } else if (paid || sticker) {
    const r = paid ?? sticker;
    addActivity({
      platform: 'youtube',
      kind: 'superchat',
      id: `youtube-${r.id}`,
      user: simple(r.authorName).replace(/^@/, '') || 'YouTube',
      amount: simple(r.purchaseAmountText) || undefined,
      message: paid ? textOf(runsToParts(paid.message?.runs)) || undefined : 'Super Sticker',
      time: usecToMs(r.timestampUsec),
    });
  } else if (giftBuy) {
    const h = giftBuy.header?.liveChatSponsorshipsHeaderRenderer ?? {};
    const line = simple(h.primaryText);
    addActivity({
      platform: 'youtube',
      kind: 'gift-bomb',
      id: `youtube-${giftBuy.id}`,
      user: simple(h.authorName).replace(/^@/, '') || 'YouTube',
      count: Number(line.match(/\d+/)?.[0]) || undefined,
      time: usecToMs(giftBuy.timestampUsec),
    });
  } else if (giftGot) {
    const line = simple(giftGot.message);
    addActivity({
      platform: 'youtube',
      kind: 'gift',
      id: `youtube-${giftGot.id}`,
      user: line.match(/gift(?:ed)? membership by (.+)$/i)?.[1]?.replace(/^@/, '').trim() || 'Someone',
      recipient: simple(giftGot.authorName).replace(/^@/, '') || 'YouTube',
      fromBomb: true, // YouTube gifts always come as a batch, counted on the gift-bomb row
      time: usecToMs(giftGot.timestampUsec),
    });
  }
}

export function startYouTube(input: string, emit: Emit, { chatOnly = false }: SourceOptions = {}): ChatSource {
  const liveUrl = youtubeLiveUrl(input);
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let viewerTimer: NodeJS.Timeout | undefined;
  const seen = new Set<string>();

  const startViewers = (videoId: string, clientVersion: string) => {
    if (chatOnly) return;
    clearInterval(viewerTimer);
    const poll = async () => {
      try {
        const count = await fetchYouTubeViewers(videoId, clientVersion);
        if (!stopped) emit({ type: 'viewers', platform: 'youtube', count });
      } catch {
        /* keep the last number on a one-off hiccup */
      }
    };
    poll();
    viewerTimer = setInterval(poll, VIEWER_POLL_MS);
  };
  const stopViewers = () => {
    clearInterval(viewerTimer);
    viewerTimer = undefined;
    if (!stopped) emit({ type: 'viewers', platform: 'youtube', count: null });
  };

  const status = (state: 'connecting' | 'connected' | 'waiting' | 'error', detail: string) =>
    emit({ type: 'status', platform: 'youtube', state, detail });

  const later = (fn: () => void, ms: number) => {
    if (!stopped) timer = setTimeout(fn, ms);
  };

  // Names by YouTube channel ID, so "messages removed" actions can say who.
  const names = new Map<string, string>();

  const handleItem = (item: any) => {
    const r0 = Object.values(item ?? {})[0] as any;
    if (r0?.authorExternalChannelId && r0.authorName) {
      names.set(r0.authorExternalChannelId, simple(r0.authorName).replace(/^@/, ''));
      if (names.size > 20000) names.delete(names.keys().next().value!);
    }
    if (!chatOnly) recordYouTubeItem(item);
    const text = item.liveChatTextMessageRenderer;
    const paid = item.liveChatPaidMessageRenderer;
    const sticker = item.liveChatPaidStickerRenderer;
    const member = item.liveChatMembershipItemRenderer;
    const r = text ?? paid ?? sticker ?? member;
    if (!r?.id || seen.has(r.id)) return;
    seen.add(r.id);
    if (seen.size > 5000) seen.delete(seen.values().next().value!);

    let parts = runsToParts(r.message?.runs);
    if (member) {
      const header = simple(member.headerSubtext) || simple(member.headerPrimaryText);
      parts = [{ type: 'text', text: header }, ...(parts.length ? [{ type: 'text' as const, text: ' — ' }, ...parts] : [])];
    }
    if (sticker && parts.length === 0) parts = [{ type: 'text', text: 'sent a Super Sticker' }];

    emit({
      type: 'chat',
      platform: 'youtube',
      id: r.id,
      user: simple(r.authorName).replace(/^@/, '') || 'YouTube',
      userId: typeof r.authorExternalChannelId === 'string' ? r.authorExternalChannelId : undefined,
      avatarUrl: r.authorPhoto?.thumbnails?.at(-1)?.url,
      badges: badges(r),
      badgeIcons: badgeIcons(r),
      parts,
      time: r.timestampUsec ? Math.floor(Number(r.timestampUsec) / 1000) : Date.now(),
      kind: text ? 'message' : 'highlight',
      amount: simple(r.purchaseAmountText) || undefined,
      event: paid || sticker ? { type: 'superchat', amount: moneyValue(simple(r.purchaseAmountText)) } : member ? { type: 'member' } : undefined,
    });
  };

  const poll = async (session: ChatSession, videoId: string) => {
    if (stopped) return;
    try {
      const url =
        'https://www.youtube.com/youtubei/v1/live_chat/get_live_chat?prettyPrint=false' +
        (session.apiKey ? `&key=${session.apiKey}` : '');
      const res = await fetch(url, {
        method: 'POST',
        headers: { ...HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          context: { client: { clientName: 'WEB', clientVersion: session.clientVersion, hl: 'en', gl: 'US' } },
          continuation: session.continuation,
        }),
      });
      if (!res.ok) throw new Error(`YouTube answered ${res.status}`);
      const data: any = await res.json();
      const chat = data?.continuationContents?.liveChatContinuation;
      if (!chat) {
        status('waiting', 'stream ended, checking for the next one');
        stopViewers();
        later(start, NOT_LIVE_RETRY_MS);
        return;
      }
      for (const action of chat.actions ?? []) {
        const item = action.addChatItemAction?.item;
        if (item) handleItem(item);
        // Removed by a mod (here, in YouTube Studio, or YouTube's own filter).
        const gone = action.removeChatItemAction?.targetItemId;
        if (gone) emit({ type: 'moderation', platform: 'youtube', action: 'delete', messageId: gone, by: 'platform' });
        const byAuthor = action.removeChatItemByAuthorAction?.externalChannelId ?? action.markChatItemsByAuthorAsDeletedAction?.externalChannelId;
        if (byAuthor) emit({ type: 'moderation', platform: 'youtube', action: 'ban', userId: byAuthor, by: 'platform' });
        // A mod banned or timed out someone: YouTube removes their messages (it doesn't say which of the two).
        const removed = action.markChatItemsByAuthorAsDeletedAction ?? action.removeChatItemByAuthorAction;
        if (removed?.externalChannelId && !chatOnly) {
          addActivity({
            platform: 'youtube',
            kind: 'ban',
            id: `youtube-removed-${removed.externalChannelId}-${Math.floor(Date.now() / 60_000)}`,
            user: names.get(removed.externalChannelId) ?? `channel ${removed.externalChannelId}`,
            userId: removed.externalChannelId,
            reason: 'Messages removed by a mod (ban or timeout; YouTube doesn\'t say which)',
          });
        }
      }
      const next = chat.continuations?.[0];
      const c =
        next?.invalidationContinuationData ?? next?.timedContinuationData ?? next?.reloadContinuationData;
      if (!c?.continuation) {
        status('waiting', 'stream ended, checking for the next one');
        stopViewers();
        later(start, NOT_LIVE_RETRY_MS);
        return;
      }
      session.continuation = c.continuation;
      const wait = Math.min(Math.max(Number(c.timeoutMs) || 2000, 1000), 10000);
      later(() => poll(session, videoId), wait);
    } catch (err) {
      status('error', `${(err as Error).message}; retrying`);
      later(start, 15_000);
    }
  };

  const start = async () => {
    if (stopped || !liveUrl) return;
    status('connecting', 'looking for the live stream');
    try {
      const videoId = await findVideoId(liveUrl);
      if (!videoId) {
        status('waiting', 'not live right now; checking every minute');
        stopViewers();
        later(start, NOT_LIVE_RETRY_MS);
        return;
      }
      const session = await openChat(videoId);
      if (!session) {
        status('waiting', 'no live chat on this stream yet; checking every minute');
        stopViewers();
        later(start, NOT_LIVE_RETRY_MS);
        return;
      }
      status('connected', `video ${videoId}`);
      startViewers(videoId, session.clientVersion);
      poll(session, videoId);
    } catch (err) {
      status('error', `${(err as Error).message}; retrying in 10 s`);
      later(start, 10_000);
    }
  };

  if (!liveUrl) {
    emit({ type: 'status', platform: 'youtube', state: 'off', detail: 'no channel set' });
    return { stop() {} };
  }
  start();
  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
      clearInterval(viewerTimer);
    },
  };
}
