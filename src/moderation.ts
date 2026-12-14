// Moderation from the chat screen: time out, ban, unban and delete a message, on
// Twitch and YouTube, without opening either site.
//
// Twitch uses your main Twitch sign-in (permissions moderator:manage:banned_users
// and moderator:manage:chat_messages). YouTube uses the Google sign-in in
// google-auth.ts; it can time out (a "temporary ban") and ban, but cannot delete a
// single message, because the chat is read from YouTube's website feed and those
// message IDs are not the ones the official API knows.
import { hasScope, helix, signedInUser } from './twitch-auth.ts';
import { youtube, youtubeSignedIn, YouTubeApiError } from './google-auth.ts';
import { addActivity } from './activity.ts';
import type { Emit, ModerationEvent, Platform } from './types.ts';

export const MOD_SCOPES = ['moderator:manage:banned_users', 'moderator:manage:chat_messages'];

export type ModAction = 'timeout' | 'ban' | 'unban' | 'delete';

export interface ModRequest {
  platform: Platform;
  action: ModAction;
  /** Twitch user ID, or YouTube channel ID (UC…). */
  userId: string;
  /** Shown in messages and the log line. */
  user: string;
  /** For 'delete' (Twitch only). */
  messageId?: string;
  /** For 'timeout': 1 second to 14 days on Twitch; YouTube allows the same. */
  seconds?: number;
  reason?: string;
}

export const MOD_LIMITS = { minSeconds: 1, maxSeconds: 1_209_600, reasonMax: 500 };

let emit: Emit = () => {};
export function initModeration(emitter: Emit) {
  emit = emitter;
}

/** Plain-words length for the result line: "10 minutes", "1 hour", "45 seconds". */
export function durationText(seconds: number): string {
  const units: [number, string][] = [
    [86_400, 'day'],
    [3_600, 'hour'],
    [60, 'minute'],
    [1, 'second'],
  ];
  for (const [size, name] of units) {
    if (seconds >= size && seconds % size === 0) {
      const n = seconds / size;
      return `${n} ${name}${n === 1 ? '' : 's'}`;
    }
  }
  return `${seconds} seconds`;
}

export function checkRequest(r: ModRequest): string | null {
  if (r.platform !== 'twitch' && r.platform !== 'youtube') return 'Unknown platform.';
  if (!['timeout', 'ban', 'unban', 'delete'].includes(r.action)) return 'Unknown action.';
  if (!r.userId || !/^[\w-]{1,64}$/.test(r.userId)) return 'This message has no account ID, so it cannot be moderated.';
  if (r.action === 'delete') {
    if (r.platform === 'youtube') return 'YouTube messages cannot be deleted one at a time from here. Use Time out instead.';
    if (!r.messageId || !/^[\w-]{1,64}$/.test(r.messageId)) return 'This message has no ID, so it cannot be deleted.';
  }
  if (r.action === 'timeout') {
    const s = Number(r.seconds);
    if (!Number.isInteger(s) || s < MOD_LIMITS.minSeconds || s > MOD_LIMITS.maxSeconds) {
      return 'A timeout can be 1 second to 14 days.';
    }
  }
  if (r.reason && r.reason.length > MOD_LIMITS.reasonMax) return `The reason can be at most ${MOD_LIMITS.reasonMax} characters.`;
  return null;
}

// ---------- Twitch ----------

function twitchFriendly(err: unknown): string {
  const e = err as { status?: number; message?: string };
  if (e.status === 401 || /scope|missing/i.test(e.message ?? '')) {
    return 'Twitch needs new permissions to moderate. Press Reconnect Twitch.';
  }
  if (e.status === 403) return 'Twitch said no: that account can’t be moderated (the streamer, or another mod you can’t act on).';
  if (e.status === 400 && /not banned/i.test(e.message ?? '')) return 'That user is not banned or timed out.';
  if (e.status === 400 && /already banned/i.test(e.message ?? '')) return 'That user is already banned.';
  if (e.status === 429) return 'Twitch is limiting requests. Wait a few seconds and try again.';
  return e.message || 'Twitch request failed.';
}

async function twitchAction(r: ModRequest): Promise<string> {
  const me = signedInUser();
  if (!me) throw new Error('Connect Twitch first (Predictions → Connect Twitch).');
  if (!MOD_SCOPES.every(hasScope)) throw new Error('Twitch needs new permissions to moderate. Press Reconnect Twitch.');
  if (r.userId === me.userId) throw new Error('That’s your own account.');
  const ids = `broadcaster_id=${me.userId}&moderator_id=${me.userId}`;
  try {
    switch (r.action) {
      case 'timeout':
      case 'ban':
        await helix('POST', `/moderation/bans?${ids}`, {
          data: {
            user_id: r.userId,
            ...(r.action === 'timeout' ? { duration: r.seconds } : {}),
            ...(r.reason ? { reason: r.reason } : {}),
          },
        });
        return r.action === 'timeout' ? `Timed out ${r.user} for ${durationText(r.seconds!)}` : `Banned ${r.user}`;
      case 'unban':
        await helix('DELETE', `/moderation/bans?${ids}&user_id=${encodeURIComponent(r.userId)}`);
        return `Unbanned ${r.user}`;
      case 'delete':
        await helix('DELETE', `/moderation/chat?${ids}&message_id=${encodeURIComponent(r.messageId!)}`);
        return `Deleted ${r.user}’s message`;
    }
  } catch (err) {
    throw new Error(twitchFriendly(err));
  }
}

// ---------- YouTube ----------

function youtubeFriendly(err: unknown): string {
  const e = err as YouTubeApiError;
  if (e.reason === 'quotaExceeded') return "YouTube's daily limit for the app is used up. It resets at midnight Pacific time.";
  if (e.reason === 'liveChatEnded' || e.reason === 'liveChatNotFound') return 'The YouTube live chat has ended.';
  if (e.reason === 'liveChatBanNotFound') return 'That user is not banned or timed out on YouTube.';
  if (e.status === 403) return 'YouTube said no: you can only moderate your own stream’s chat.';
  if (e.status === 401) return 'Connect YouTube first (Stream → Connect YouTube).';
  return e.message || 'YouTube request failed.';
}

let chatCache: { id: string; at: number } | null = null;
/** YouTube bans are by channel; the ban ID is needed to undo one. */
const youtubeBans = new Map<string, string>();

async function liveChatId(): Promise<string> {
  if (chatCache && Date.now() - chatCache.at < 5 * 60_000) return chatCache.id;
  const data = await youtube('GET', '/liveBroadcasts?part=snippet&broadcastStatus=active&broadcastType=all&maxResults=1');
  const id = data.items?.[0]?.snippet?.liveChatId;
  if (!id) throw new Error('No live YouTube stream with chat found on the connected channel.');
  chatCache = { id, at: Date.now() };
  return id;
}

async function youtubeAction(r: ModRequest): Promise<string> {
  if (!youtubeSignedIn()) throw new Error('Connect YouTube first (Stream → Connect YouTube).');
  try {
    if (r.action === 'unban') {
      const banId = youtubeBans.get(r.userId);
      if (!banId) throw new Error('Only bans made from this app since it started can be undone here. Use YouTube Studio for older ones.');
      await youtube('DELETE', `/liveChat/bans?id=${encodeURIComponent(banId)}`);
      youtubeBans.delete(r.userId);
      return `Unbanned ${r.user}`;
    }
    const ban = await youtube('POST', '/liveChat/bans?part=snippet', {
      snippet: {
        liveChatId: await liveChatId(),
        type: r.action === 'timeout' ? 'temporary' : 'permanent',
        ...(r.action === 'timeout' ? { banDurationSeconds: r.seconds } : {}),
        bannedUserDetails: { channelId: r.userId },
      },
    });
    if (ban?.id) youtubeBans.set(r.userId, ban.id);
    return r.action === 'timeout' ? `Timed out ${r.user} for ${durationText(r.seconds!)}` : `Banned ${r.user}`;
  } catch (err) {
    if (err instanceof YouTubeApiError) {
      if (err.reason === 'liveChatEnded' || err.reason === 'liveChatNotFound') chatCache = null;
      throw new Error(youtubeFriendly(err));
    }
    throw err;
  }
}

// ---------- Both ----------

/** Runs one moderation action and tells the chat screen (and overlay) what happened. */
export async function moderate(input: ModRequest): Promise<{ result: string }> {
  const r: ModRequest = {
    platform: input.platform,
    action: input.action,
    userId: String(input.userId ?? ''),
    user: String(input.user ?? '').slice(0, 100) || 'that user',
    messageId: input.messageId ? String(input.messageId) : undefined,
    seconds: input.seconds != null ? Number(input.seconds) : undefined,
    reason: input.reason ? String(input.reason).trim() : undefined,
  };
  const problem = checkRequest(r);
  if (problem) throw new Error(problem);
  const result = r.platform === 'twitch' ? await twitchAction(r) : await youtubeAction(r);
  const event: ModerationEvent = {
    type: 'moderation',
    platform: r.platform,
    action: r.action,
    userId: r.userId,
    messageId: r.messageId,
    seconds: r.seconds,
    by: 'app',
    text: result,
  };
  emit(event);
  // Chat reports bans and timeouts by itself, but not that one was undone.
  if (r.action === 'unban') {
    addActivity({ platform: r.platform, kind: 'unban', user: r.user, userId: r.userId, channel: r.platform === 'twitch' ? signedInUser()?.login : undefined });
  }
  return { result };
}

/** What the chat screen needs to show the buttons and the reconnect hint. */
export function moderationState() {
  return {
    limits: MOD_LIMITS,
    twitch: { signedIn: !!signedInUser(), userId: signedInUser()?.userId ?? null, hasScopes: MOD_SCOPES.every(hasScope) },
    youtube: { signedIn: youtubeSignedIn() },
  };
}
