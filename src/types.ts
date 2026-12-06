export type Platform = 'twitch' | 'youtube';

export type MessagePart =
  | { type: 'text'; text: string }
  | { type: 'emote'; url: string; alt: string };

export interface ChatMessage {
  type: 'chat';
  platform: Platform;
  id: string;
  user: string;
  color?: string;
  badges: string[];
  parts: MessagePart[];
  time: number;
  /** 'message' for normal chat, 'highlight' for Super Chats, memberships, cheers and similar */
  kind: 'message' | 'highlight';
  /** e.g. "$5.00" for a Super Chat or "100 bits" for a cheer */
  amount?: string;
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
