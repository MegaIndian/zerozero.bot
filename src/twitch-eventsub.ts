// Twitch's live event feed (EventSub over a WebSocket), for what chat doesn't show:
// new follows, and who banned or unbanned someone and why. Needs the main Twitch
// sign-in, as the channel's owner or one of its mods. Subs, gifts, raids, cheers,
// and bans without the reason come from chat (twitch.ts) and work with no sign-in.
import { helix, hasScope, signedInUser } from './twitch-auth.ts';
import { addActivity } from './activity.ts';
import { startTwitchDesk } from './twitch-desk.ts';
import { normalizeTwitchChannel } from './twitch.ts';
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

const REDEMPTION = 'channel.channel_points_custom_reward_redemption.add';
type Reward = {
  type: 'reward'; platform: 'twitch'; id: string; user: string; userId: string;
  rewardId: string; title: string; value: string; amount: number;
};

// Text redemptions already arrive through chat, where screening applies.
export function rewardFeed(owner: string, handle: (reward: Reward) => void) {
  const recent = new Set<string>();
  return (event: any) => {
    if (!event?.id || event.broadcaster_user_id !== owner || event.user_input !== '' ||
        !event.reward?.id || !event.reward.title || recent.has(event.id)) return;
    recent.add(event.id);
    if (recent.size > 500) recent.delete(recent.values().next().value!);
    handle({ type: 'reward', platform: 'twitch', id: event.id, user: event.user_name || event.user_login,
      userId: event.user_id, rewardId: event.reward.id, title: event.reward.title, value: event.reward.title,
      amount: event.reward.cost });
  };
}

export function recordFollow(channel: string, e: { user_id?: string; user_login: string; user_name?: string; followed_at: string }, msgId: string) {
  addActivity({
    platform: 'twitch',
    kind: 'follow',
    id: `twitch-follow-${e.user_id || msgId}-${e.followed_at || ''}`,
    user: e.user_name || e.user_login,
    time: Date.parse(e.followed_at) || Date.now(),
  }, { channel, uid: e.user_id, login: e.user_login });
}

let stopCurrent: (() => void) | null = null;

/** (Re)starts the feed for a channel; call again when the channel or the sign-in changes. */
export function startTwitchEvents(channel: string, emitter: Emit, deskProfile: string | null = null,
  onReward?: (reward: Reward) => void,
  points?: { feed: (problem: string) => void; redeem: (event: unknown) => void }): void {
  emit = emitter;
  stopCurrent?.();
  stopCurrent = null;
  const login = normalizeTwitchChannel(channel);
  const desk = startTwitchDesk(deskProfile, login);
  if (!login) return setState({ status: 'off', detail: 'no Twitch channel set', follows: false, bans: false });
  const me = signedInUser();
  if (!me) {
    return setState({ status: 'signed-out', detail: 'Connect Twitch to see follows and who banned whom', follows: false, bans: false });
  }
  const wantFollows = hasScope(FEED_SCOPES.follows);
  const wantBans = hasScope(FEED_SCOPES.bans);
  const reward = onReward && me.login === login && hasScope('channel:read:redemptions') ? rewardFeed(me.userId, onReward) : null;
  if (!wantFollows && !wantBans && !desk.wantsEvents && !reward && !points) {
    return setState({ status: 'reconnect', detail: 'Reconnect Twitch once to allow follows and ban details', follows: false, bans: false });
  }

  let pointsError = 'Waiting for Twitch redemptions.';
  let stopped = false;
  let ws: WebSocket | undefined;
  let watchdog: NodeJS.Timeout | undefined;
  let retryTimer: NodeJS.Timeout | undefined;
  let retryDelay = 2000;
  let keepaliveSecs = 10;
  stopCurrent = () => {
    stopped = true;
    points?.feed('Waiting for Twitch to reconnect.');
    clearTimeout(watchdog);
    clearTimeout(retryTimer);
    ws?.close();
  };

  const subscribe = async (sessionId: string) => {
    const users = await helix('GET', `/users?login=${encodeURIComponent(login)}`);
    if (stopped) return;
    const channelId = users?.data?.[0]?.id;
    if (!channelId) throw new Error(`Twitch has no channel called ${login}`);
    const transport = { method: 'websocket', session_id: sessionId };
    const tryOne = async (type: string, version: string, condition: Record<string, string>) => {
      if (stopped) return 'Connection stopped';
      try {
        await helix('POST', '/eventsub/subscriptions', { type, version, condition, transport });
        return null;
      } catch (err) {
        return (err as Error).message;
      }
    };
    const problems: string[] = [];
    await desk.subscribe(channelId, tryOne);
    if ((reward || points) && me.userId === channelId) {
      const error = await tryOne(REDEMPTION, '1', { broadcaster_user_id: channelId });
      if (!stopped) points?.feed(pointsError = error || '');
      if (error) problems.push('channel points: ' + error);
    }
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
    if (!follows && !bans && (wantFollows || wantBans)) {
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
        points?.feed(pointsError);
        oldSocket?.close(); // Twitch carries the subscriptions over to the new connection
        return;
      }
      subscribe(msg.payload.session.id).catch((err) => {
        desk.offline();
        if (!stopped) points?.feed((err as Error).message);
        if (!stopped) setState({ status: 'error', detail: (err as Error).message, follows: false, bans: false });
      });
    } else if (type === 'session_reconnect') {
      const next = msg.payload?.session?.reconnect_url;
      if (next) {
        points?.feed('Reconnecting to Twitch.');
        open(next, true, socket);
      }
    } else if (type === 'revocation') {
      const what = msg.payload?.subscription?.type ?? 'event feed';
      desk.offline(what);
      if (what === REDEMPTION) points?.feed(pointsError = 'Twitch stopped redemptions. Reconnect Twitch.');
      setState({ ...state, status: 'error', detail: `Twitch stopped ${what} (${msg.payload?.subscription?.status}); reconnect Twitch` });
    } else if (type === 'notification') {
      const sub = msg.metadata.subscription_type;
      const e = msg.payload?.event ?? {};
      const msgId = msg.metadata.message_id;
      if (sub === REDEMPTION) {
        points?.redeem(e);
        reward?.(e);
        return;
      }
      if (sub === 'user.whisper.message' || sub === 'automod.message.hold' || sub === 'automod.message.update') {
        desk.receive(sub, e);
        return;
      }
      if (sub === 'channel.follow') {
        recordFollow(login, e, msgId);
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
    watchdog = setTimeout(() => {
      points?.feed('Twitch stopped responding.');
      socket.close();
    }, secs * 1000);
  };

  function open(url: string, isReconnect = false, oldSocket?: WebSocket) {
    if (stopped) return;
    if (!isReconnect) setState({ status: 'connecting', detail: `#${login}`, follows: state.follows, bans: state.bans });
    const socket = new WebSocket(url);
    ws = socket;
    socket.addEventListener('message', (ev) => {
      if (stopped || ws !== socket) return;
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
      desk.offline();
      points?.feed('Waiting for Twitch to reconnect.');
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
