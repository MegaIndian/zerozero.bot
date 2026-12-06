export type Platform = 'twitch' | 'youtube';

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
  color?: string;
  /** Role names used for permissions, e.g. ["Mod", "Sub"]. */
  badges: string[];
  /** Badge pictures to show, in the platform's own order. */
  badgeIcons?: BadgeIcon[];
  parts: MessagePart[];
  time: number;
  /** 'message' for normal chat, 'highlight' for Super Chats, memberships, cheers and similar */
  kind: 'message' | 'highlight';
  /** e.g. "$5.00" for a Super Chat or "100 bits" for a cheer */
  amount?: string;
  /** What happened, for subs, gifts, raids, bits, Super Chats and memberships (alerts use it). */
  event?: StreamEvent;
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

/** Twitch sign-in, prediction and chat-command and Ask AI updates (shapes in twitch-auth.ts, predictions.ts, commands.ts, ask.ts). */
export interface OtherEvent {
  type: 'auth' | 'bot-auth' | 'prediction' | 'command' | 'youtube-auth' | 'poll' | 'ask';
  [key: string]: unknown;
}

export type BotEvent = ChatMessage | StatusEvent | ViewersEvent | OtherEvent;

/** How often viewer counts are refreshed. */
export const VIEWER_POLL_MS = 30_000;

export type Emit = (event: BotEvent) => void;

export interface ChatSource {
  stop(): void;
}
