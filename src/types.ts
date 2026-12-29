export type Platform = 'twitch' | 'youtube' | 'kick' | 'tiktok';

export type MessagePart =
  | { type: 'text'; text: string }
  | { type: 'emote'; url: string; alt: string };

/** A badge picture shown before a name, e.g. a Twitch sub badge or a YouTube member badge. */
export interface BadgeIcon {
  /** Platform's badge set, e.g. "subscriber", "moderator", "member" */
  id: string;
  /** Tooltip, e.g. "1-Year Subscriber (14 months)" */
  title: string;
  url: string;
}

export interface ChatMessage {
  type: 'chat';
  platform: Platform;
  id: string;
  user: string;
  /** Account ID for moderation: Twitch user ID, or YouTube channel ID (UC…). */
  userId?: string;
  avatarUrl?: string;
  firstMessage?: boolean;
  reply?: { parent: string; root: string; user: string };
  color?: string;
  /** Role names used for permissions, e.g. ["Mod", "Sub"]. */
  badges: string[];
  /** Badge pictures to show, in the platform's own order. */
  badgeIcons?: BadgeIcon[];
  /** Optional Twitch display metadata for search only. Never use for permissions. */
  subTier?: 1 | 2 | 3;
  parts: MessagePart[];
  time: number;
  /** 'message' for normal chat, 'highlight' for Super Chats, memberships, cheers and similar */
  kind: 'message' | 'highlight';
  /** e.g. "$5.00" for a Super Chat or "100 bits" for a cheer */
  amount?: string;
  /** What happened, for subs, gifts, raids, bits, Super Chats and memberships (alerts use it). */
  event?: StreamEvent;
  /** Twitch channel point reward this message came with (rewards that ask the viewer for text). */
  rewardId?: string;
  /** Twitch Shared Chat: the ID of the original, when the same message shows in several channels. */
  sourceId?: string;
  /** Twitch Shared Chat: typed in the partner's channel, not this one. */
  otherChannel?: boolean;
  /** Set when a banned word (banned-words.ts) hit this message: the term it matched. */
  banned?: string;
  /** Set when the message is kept off the overlay and alerts; the app still shows it, folded. */
  hidden?: string;
}

export type StreamEventType = 'sub' | 'resub' | 'gift' | 'bits' | 'raid' | 'superchat' | 'member';

export interface StreamEvent {
  type: StreamEventType;
  /** Bits, gifted subs, raiders, months subscribed, or the Super Chat value in its own currency. */
  amount?: number;
}

export type ConnectionState = 'off' | 'connecting' | 'connected' | 'waiting' | 'error';

export interface StatusEvent {
  type: 'status';
  platform: Platform;
  state: ConnectionState;
  detail: string;
}

export interface ViewersEvent {
  type: 'viewers';
  platform: Platform;
  /** Live viewers right now, or null when the channel is offline / unknown. */
  count: number | null;
}

/** Twitch sign-in, prediction, chat-command, Ask AI, activity, TTS and OBS updates (shapes in twitch-auth.ts, predictions.ts, commands.ts, ask.ts, activity.ts, twitch-eventsub.ts, tts.ts, obs.ts, hotkeys.ts, counters.ts, auto-predictions.ts, people.ts, other-chats.ts, banned-words.ts, voice.ts, voice-actions.ts). */
export interface OtherEvent {
  type: 'auth' | 'bot-auth' | 'prediction' | 'command' | 'youtube-auth' | 'poll' | 'ask' | 'activity' | 'activity-feed' | 'profile' | 'plugins' | 'tts' | 'tts-log' | 'obs' | 'obs-hotkeys' | 'counters' | 'autopredict' | 'voice' | 'voice-line' | 'voice-actions' | 'people' | 'other-chat' | 'other-chats' | 'banned-words';
  [key: string]: unknown;
}

/**
 * Someone was timed out, banned or unbanned, or a message was deleted: from this app
 * (by: 'app') or seen in chat from another mod or the site itself (by: 'platform').
 * The chat screen greys out (and the overlay removes) the matching messages.
 */
export interface ModerationEvent {
  type: 'moderation';
  platform: Platform;
  action: 'timeout' | 'ban' | 'unban' | 'delete' | 'clear';
  /** Whose messages; absent for 'clear' (whole chat cleared) and some deletes. */
  userId?: string;
  messageId?: string;
  seconds?: number;
  by: 'app' | 'platform';
  /** Result line, e.g. "Timed out NightOwl for 10 minutes" (app actions only). */
  text?: string;
}

export type BotEvent = ChatMessage | StatusEvent | ViewersEvent | ModerationEvent | OtherEvent;

/** How often viewer counts are refreshed. */
export const VIEWER_POLL_MS = 30_000;

export type Emit = (event: BotEvent) => void;

/** chatOnly: someone else's chat (other-chats.ts). No Activity rows and no viewer count. */
export interface SourceOptions {
  chatOnly?: boolean;
}

export interface ChatSource {
  stop(): void;
}
