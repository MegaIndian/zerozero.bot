// Twitch's live event feed (EventSub over a WebSocket), for what chat doesn't show:
// new follows, and who banned or unbanned someone and why. Needs the main Twitch
// sign-in, as the channel's owner or one of its mods. Subs, gifts, raids, cheers,
// and bans without the reason come from chat (twitch.ts) and work with no sign-in.
import { helix, hasScope, signedInUser } from './twitch-auth.ts';
import { addActivity } from './activity.ts';
import type { Emit } from './types.ts';

const WS_URL = process.env.ZZB_TWITCH_EVENTSUB_URL || 'wss://eventsub.wss.twitch.tv/ws';

export interface FeedState {
  type: 'activity-feed';
  status: 'off' | 'signed-out' | 'reconnect' | 'connecting' | 'connected' | 'error';
  detail: string;
  follows: boolean;
  bans: boolean;
}

let state: FeedState = { type: 'activity-feed', status: 'off', detail: 'no Twitch channel set', follows: false, bans: false };
let emit: Emit = () => {};
export const feedState = () => state;

function setState(next: Omit<FeedState, 'type'>) {
  state = { type: 'activity-feed', ...next };
  emit(state as any);
}

export const FEED_SCOPES = { follows: 'moderator:read:followers', bans: 'channel:moderate' };

let stopCurrent: (() => void) | null = null;

/** (Re)starts the feed for a channel; call again when the channel or the sign-in changes. */
export function startTwitchEvents(channel: string, emitter: Emit): void {
  emit = emitter;
  stopCurrent?.();
  stopCurrent = null;
  const login = channel.trim().toLowerCase();
  if (!login) return setState({ status: 'off', detail: 'no Twitch channel set', follows: false, bans: false });
  const me = signedInUser();
  if (!me) {
    return setState({ status: 'signed-out', detail: 'Connect Twitch to see follows and who banned whom', follows: false, bans: false });
  }
  const wantFollows = hasScope(FEED_SCOPES.follows);
  const wantBans = hasScope(FEED_SCOPES.bans);
  if (!wantFollows && !wantBans) {
    return setState({ status: 'reconnect', detail: 'Reconnect Twitch once to allow follows and ban details', follows: false, bans: false });
  }

  let stopped = false;
  let ws: WebSocket | undefined;
  let watchdog: NodeJS.Timeout | undefined;
  let retryTimer: NodeJS.Timeout | undefined;
  let retryDelay = 2000;
  let keepaliveSecs = 10;
  stopCurrent = () => {
    stopped = true;
    clearTimeout(watchdog);
    clearTimeout(retryTimer);
    ws?.close();
  };

  const subscribe = async (sessionId: string) => {
    const users = await helix('GET', `/users?login=${encodeURIComponent(login)}`);
    const channelId = users?.data?.[0]?.id;
    if (!channelId) throw new Error(`Twitch has no channel called ${login}`);
    const transport = { method: 'websocket', session_id: sessionId };
    const tryOne = async (type: string, version: string, condition: Record<string, string>) => {
      try {
        await helix('POST', '/eventsub/subscriptions', { type, version, condition, transport });
        return null;
      } catch (err) {
        return (err as Error).message;
      }
    };
    const problems: string[] = [];
    let follows = false;
    let bans = false;
    if (wantFollows) {
      const e = await tryOne('channel.follow', '2', { broadcaster_user_id: channelId, moderator_user_id: me.userId });
      follows = !e;
      if (e) problems.push(`follows: ${e}`);
    }
    if (wantBans) {
      const e1 = await tryOne('channel.ban', '1', { broadcaster_user_id: channelId });
      const e2 = await tryOne('channel.unban', '1', { broadcaster_user_id: channelId });
      bans = !e1 && !e2;
      if (e1 || e2) problems.push(`bans: ${e1 || e2}`);
    }
    if (stopped) return;
    if (!follows && !bans) {
      const notMine = me.login !== login ? ` (signed in as ${me.login}, which must be ${login} or one of its mods)` : '';
      return setState({ status: 'error', detail: `Twitch refused the event feed${notMine}: ${problems.join('; ')}`, follows, bans });
    }
    setState({
      status: 'connected',
      detail: problems.length ? `partly on: ${problems.join('; ')}` : `#${login}`,
      follows,
      bans,
    });
  };

  const handle = (msg: any, socket: WebSocket, isReconnect: boolean, oldSocket?: WebSocket) => {
    const type = msg?.metadata?.message_type;
    const keepalive = Number(msg?.payload?.session?.keepalive_timeout_seconds) || 0;
    if (type === 'session_welcome') {
      retryDelay = 2000;
      if (keepalive) keepaliveSecs = keepalive;
      if (isReconnect) {
        oldSocket?.close(); // Twitch carries the subscriptions over to the new connection
        return;
      }
      subscribe(msg.payload.session.id).catch((err) => {
        if (!stopped) setState({ status: 'error', detail: (err as Error).message, follows: false, bans: false });
      });
    } else if (type === 'session_reconnect') {
      const next = msg.payload?.session?.reconnect_url;
      if (next) open(next, true, socket);
    } else if (type === 'revocation') {
      const what = msg.payload?.subscription?.type ?? 'event feed';
      setState({ ...state, status: 'error', detail: `Twitch stopped ${what} (${msg.payload?.subscription?.status}); reconnect Twitch` });
    } else if (type === 'notification') {
      const sub = msg.metadata.subscription_type;
      const e = msg.payload?.event ?? {};
      const msgId = msg.metadata.message_id;
      if (sub === 'channel.follow') {
        addActivity({
          platform: 'twitch',
          kind: 'follow',
          id: `twitch-follow-${e.user_id || msgId}-${e.followed_at || ''}`,
          user: e.user_name || e.user_login,
          time: Date.parse(e.followed_at) || Date.now(),
        });
      } else if (sub === 'channel.ban') {
        const start = Date.parse(e.banned_at) || Date.now();
        const end = Date.parse(e.ends_at);
        addActivity({
          platform: 'twitch',
          kind: e.is_permanent === false ? 'timeout' : 'ban',
          id: `twitch-ban-${msgId}`,
          user: e.user_name || e.user_login,
          userId: e.user_id || undefined,
          channel: login,
          moderator: e.moderator_user_name || undefined,
          reason: e.reason || undefined,
          duration: Number.isFinite(end) ? Math.round((end - start) / 1000) : undefined,
          time: start,
        });
      } else if (sub === 'channel.unban') {
        addActivity({
          platform: 'twitch',
          kind: 'unban',
          id: `twitch-unban-${msgId}`,
          user: e.user_name || e.user_login,
          userId: e.user_id || undefined,
          channel: login,
          moderator: e.moderator_user_name || undefined,
        });
      }
    }
  };

  const armWatchdog = (socket: WebSocket) => {
    clearTimeout(watchdog);
    const secs = keepaliveSecs + 10;
    watchdog = setTimeout(() => socket.close(), secs * 1000);
  };

  function open(url: string, isReconnect = false, oldSocket?: WebSocket) {
    if (stopped) return;
    if (!isReconnect) setState({ status: 'connecting', detail: `#${login}`, follows: state.follows, bans: state.bans });
    const socket = new WebSocket(url);
    ws = socket;
    socket.addEventListener('message', (ev) => {
      if (ws !== socket) return;
      armWatchdog(socket);
      let msg: any;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      handle(msg, socket, isReconnect, oldSocket);
    });
    socket.addEventListener('close', () => {
      if (stopped || ws !== socket) return; // an old socket after a reconnect
      clearTimeout(watchdog);
      setState({ ...state, status: 'connecting', detail: `lost connection, retrying in ${Math.round(retryDelay / 1000)} s` });
      retryTimer = setTimeout(() => open(WS_URL), retryDelay);
      retryDelay = Math.min(retryDelay * 2, 60_000);
    });
    socket.addEventListener('error', () => {
      /* close follows */
    });
  }
  open(WS_URL);
}
