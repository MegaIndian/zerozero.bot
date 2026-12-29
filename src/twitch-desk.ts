// Private, in-memory Twitch events. Never put these on the general /events feed,
// which is also consumed by OBS, overlays and automations.
import { randomUUID } from 'node:crypto';
import { DESK_SCOPES, hasScope, helix, signedInUser, startDeskLogin, TwitchApiError } from './twitch-auth.ts';

const modes = ['slow_mode', 'follower_mode', 'subscriber_mode', 'emote_mode', 'unique_chat_mode'] as const;
type Mode = typeof modes[number];
type Item = { id: string; user: string; text: string; time: number; reason?: string };
type Subscribe = (type: string, version: string, condition: Record<string, string>) => Promise<string | null>;
type Connection = 'off' | 'connecting' | 'connected' | 'error';
const permissions = { hasScope, helix, signedInUser, startDeskLogin };

function modeChange(mode: Mode, enabled: boolean, duration: number) {
  if (!modes.includes(mode) || typeof enabled !== 'boolean') throw new Error('Choose a Twitch chat mode.');
  const result: Record<string, boolean | number> = { [mode]: enabled };
  if (enabled && (mode === 'slow_mode' || mode === 'follower_mode')) {
    const slow = mode === 'slow_mode';
    if (!Number.isInteger(duration) || duration < (slow ? 3 : 0) || duration > (slow ? 120 : 129600)) {
      throw new Error(slow ? 'Choose 3 to 120 seconds.' : 'Choose 0 to 129600 minutes.');
    }
    result[slow ? 'slow_mode_wait_time' : 'follower_mode_duration'] = duration;
  }
  return result;
}

export function createTwitchDesk(api = permissions) {
  function begin(profile: string | null, channel: string) {
    const user = api.signedInUser();
    const session = randomUUID();
    const allowed = (key: keyof typeof DESK_SCOPES) => Boolean(profile && user && api.hasScope(DESK_SCOPES[key]));
    const held = new Map<string, Item>();
    const inbox = new Map<string, Item>();
    const resolved = new Set<string>();
    const busy = new Set<string>();
    const connection: Record<'review' | 'whispers', Connection> = {
      review: allowed('review') ? 'connecting' : 'off',
      whispers: allowed('whispers') ? 'connecting' : 'off',
    };
    let broadcaster = '';
    let clip: { id: string; expires: number; state: 'pending' | 'created' | 'failed' } | undefined;
    function active() {
      return Boolean(profile && current === desk && api.signedInUser()?.userId === user?.userId);
    }
    function check() {
      if (!active()) throw new Error('Twitch account or profile changed. Reopen the Twitch desk.');
    }
    function finish(id: string) {
      held.delete(id);
      resolved.add(id);
      if (resolved.size > 200) resolved.delete(resolved.values().next().value!);
    }
    function push(list: Map<string, Item>, item: Item) {
      if (!item.id || !item.text || list.has(item.id)) return;
      list.set(item.id, item);
      if (list.size > 100) list.delete(list.keys().next().value!);
    }
    function receive(type: string, event: any) {
      if (!active() || !user || !event) return;
      if (type === 'user.whisper.message') {
        if (event.to_user_id !== user.userId || !allowed('whispers')) return;
        push(inbox, { id: event.whisper_id, user: event.from_user_name || event.from_user_login,
          text: event.whisper?.text, time: Date.now() });
        return;
      }
      if (!broadcaster || event.broadcaster_user_id !== broadcaster || !allowed('review') || !event.message_id) return;
      if (type === 'automod.message.update') finish(event.message_id);
      if (type !== 'automod.message.hold' || resolved.has(event.message_id)) return;
      push(held, { id: event.message_id, user: event.user_name || event.user_login,
        text: event.message?.text, time: Date.parse(event.held_at) || Date.now(),
        reason: event.automod?.category || (event.reason === 'blocked_term' ? 'Blocked term' : 'AutoMod') });
    }
    async function subscribe(channelId: string, attempt: Subscribe) {
      if (!active() || !user) return;
      broadcaster = channelId;
      const condition = { broadcaster_user_id: channelId, moderator_user_id: user.userId };
      if (allowed('review')) {
        const results = await Promise.all(['automod.message.hold', 'automod.message.update'].map(type => attempt(type, '2', condition)));
        connection.review = results.some(Boolean) ? 'error' : 'connected';
      }
      if (active() && allowed('whispers')) {
        connection.whispers = (await attempt('user.whisper.message', '1', { user_id: user.userId })) ? 'error' : 'connected';
      }
    }
    function offline(type?: string) {
      if (!type || type.startsWith('automod.')) {
        if (connection.review !== 'off') connection.review = 'error';
        held.clear(); // updates may have been missed during an outage
      }
      if ((!type || type === 'user.whisper.message') && connection.whispers !== 'off') connection.whispers = 'error';
    }
    async function request(body: any, profileId: string) {
      check();
      if (profileId !== profile || body?.profile !== profile) throw new Error('Reopen the Twitch desk for this profile.');
      if (body.action === 'connect') {
        const state = await api.startDeskLogin(body.whispers === true, body.clips === true);
        return { code: state.userCode, error: state.error };
      }
      if (body.action === 'status') return {
        session, account: user?.login, channel, connection: { ...connection },
        canManage: allowed('modes'), canClip: allowed('clips'), ready: Boolean(broadcaster),
      };
      if (!user || !channel || body.session !== session) throw new Error('Twitch changed. Reopen the Twitch desk.');
      if (body.action === 'whispers' || body.action === 'clear') {
        if (!allowed('whispers')) throw new Error('Reconnect with whisper access.');
        if (body.action === 'clear') inbox.clear();
        return { items: [...inbox.values()].reverse() };
      }
      if (!broadcaster) throw new Error('Waiting for Twitch. Check the channel and your connection.');
      if (body.action === 'clip' || body.action === 'clipStatus') {
        if (!allowed('clips')) throw new Error('Reconnect with permission to create clips.');
        if (body.action === 'clip') {
          if (body.confirmChannel !== channel) throw new Error('Confirm which channel to clip.');
          if (busy.has('clip') || (clip?.state === 'pending' && clip.expires > Date.now()))
            throw new Error('Wait for Twitch to finish the last clip.');
          busy.add('clip');
          try {
            const result = await api.helix('POST', '/clips?broadcaster_id=' + encodeURIComponent(broadcaster));
            check();
            const id = result.data?.[0]?.id;
            if (typeof id !== 'string' || !id) throw new Error('Twitch did not return a clip ID.');
            clip = { id, expires: Date.now() + 60000, state: 'pending' };
          } finally { busy.delete('clip'); }
        } else if (clip?.state === 'pending') {
          const pending = clip;
          const result = await api.helix('GET', '/clips?id=' + encodeURIComponent(pending.id));
          check();
          const item = result.data?.[0];
          if (item?.id === pending.id && item.broadcaster_id === broadcaster) pending.state = 'created';
          else if (Date.now() >= pending.expires) pending.state = 'failed';
        }
        return { state: clip?.state, id: clip?.state === 'created' ? clip.id : undefined };
      }
      if (body.action === 'queue' || body.action === 'decide') {
        if (!allowed('review')) throw new Error('Reconnect with AutoMod access.');
        if (body.action === 'decide') {
          const { id, decision } = body;
          if (!held.has(id) || busy.has(id) || !['ALLOW', 'DENY'].includes(decision)) throw new Error('Refresh the queue before deciding.');
          busy.add(id);
          try {
            await api.helix('POST', '/moderation/automod/message', { user_id: user.userId, msg_id: id, action: decision });
            finish(id);
          } catch (err) {
            if (err instanceof TwitchApiError && err.status === 404) finish(id);
            throw err;
          } finally { busy.delete(id); }
          check();
        }
        return { items: [...held.values()] };
      }
      if (body.action !== 'modes' && body.action !== 'change') throw new Error('Unknown Twitch desk request.');
      if (!allowed('modes')) throw new Error('Reconnect with chat settings access.');
      const change = body.action === 'change' ? modeChange(body.mode, body.enabled, body.duration) : undefined;
      const path = '/chat/settings?' + new URLSearchParams({ broadcaster_id: broadcaster, moderator_id: user.userId });
      const result = await api.helix(change ? 'PATCH' : 'GET', path, change);
      check();
      const settings = result?.data?.[0];
      if (!settings || settings.broadcaster_id !== broadcaster) throw new Error('Twitch did not confirm the settings.');
      return { modes: modes.map(mode => ({ mode, enabled: settings[mode] === true,
        duration: mode === 'slow_mode' ? settings.slow_mode_wait_time ?? 10 :
          mode === 'follower_mode' ? settings.follower_mode_duration ?? 0 : undefined })) };
    }
    // Internal deck adapter only. Never include whispers or expose this
    // snapshot (which contains the main desk session) to a remote controller.
    function deckState(profileId: string) {
      if (!active() || !user || !broadcaster || profileId !== profile) return;
      const review = allowed('review') && connection.review === 'connected';
      return { session, channel, review, clips: allowed('clips'), held: review ? [...held.values()] : [] };
    }
    const desk = { receive, subscribe, offline, request, deckState, wantsEvents: allowed('review') || allowed('whispers') };
    current = desk;
    return desk;
  }
  let current: ReturnType<typeof begin>;
  return { begin, deckState: (profile: string) => current?.deckState(profile), request: (body: unknown, profile: string) => {
    if (!current) throw new Error('Waiting for the Twitch desk.');
    return current.request(body, profile);
  } };
}

const desk = createTwitchDesk();
export const startTwitchDesk = desk.begin;
export const twitchDeskRequest = desk.request;
export const twitchDeckState = desk.deckState;
