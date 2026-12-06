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

export type BotEvent = ChatMessage | StatusEvent;

export type Emit = (event: BotEvent) => void;

export interface ChatSource {
  stop(): void;
}
