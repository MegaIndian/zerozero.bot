// Only mirror to the exact live video this profile is watching. The ordinary
// title picker can also show upcoming streams and must never be used here.
import { signedInYouTubeId, youtube, YouTubeApiError } from './google-auth.ts';
import { helix, signedInUser } from './twitch-auth.ts';
import { normalizeTwitchChannel } from './twitch.ts';
import { youtubeLiveUrl } from './youtube.ts';
import { CONTROL_LIMITS, setTitle, videoTitleBody, type TitleChange } from './stream-controls.ts';
import type { Settings } from './settings.ts';
import type { StatusEvent } from './types.ts';

type Context = {
  profile: string | null;
  enabled: boolean;
  settings: Settings;
  chat?: StatusEvent;
};

const platforms = { signedInUser, signedInYouTubeId, helix, youtube };

function destination({ chat, settings }: Context) {
  const direct = youtubeLiveUrl(settings.youtubeChannel)?.match(/watch\?v=([\w-]{11})$/)?.[1];
  const connected = chat?.state === 'connected' ? /^video ([\w-]{11})$/.exec(chat.detail)?.[1] : undefined;
  if (direct && connected && direct !== connected) return;
  return direct || (settings.youtubeChannel && connected);
}

export function titleLink(context: () => Context, api = platforms) {
  let generation = 0;
  let last = '';
  let message = '';
  let retryAt = 0;
  let queue = Promise.resolve();
  let polling = false;

  // Manual edits share the same queue as polls, including the read/modify/write.
  function serial<T>(run: () => Promise<T>) {
    const result = queue.then(run);
    queue = result.then(() => {}, () => {});
    return result;
  }

  function reset() {
    generation++;
    last = message = '';
    retryAt = 0;
  }

  function snapshot() {
    const c = { ...context() };
    const user = api.signedInUser();
    const channel = api.signedInYouTubeId();
    const video = destination(c);
    const start = generation;
    const current = () => {
      const now = context();
      return !!c.profile && start === generation && c.profile === now.profile && c.settings === now.settings &&
        c.enabled === now.enabled && user?.userId === api.signedInUser()?.userId &&
        channel === api.signedInYouTubeId() && video === destination(now);
    };
    return { ...c, user, channel, video, current };
  }

  async function sync(s: ReturnType<typeof snapshot>, supplied?: string, manualVideo = false) {
    const { user, settings, video, channel, current } = s;
    if (!s.enabled || !current()) return;
    try {
      if (!user || normalizeTwitchChannel(settings.twitchChannel) !== user.login)
        throw new Error('Connect the Twitch account that owns this profile’s Twitch channel.');
      if (!channel) throw new Error('Connect YouTube in Channels.');
      if (!video) throw new Error('Waiting for this profile’s YouTube live chat. You can also set a video URL in Channels.');
      const title = supplied ?? (await api.helix('GET', '/channels?broadcaster_id=' + user.userId)).data
        ?.find((c: { broadcaster_id: string }) => c.broadcaster_id === user.userId)?.title;
      if (!current()) return;
      if (typeof title !== 'string' || !title.trim()) throw new Error('Could not read the Twitch title. Check your connection.');
      if (title.length > CONTROL_LIMITS.youtubeTitleMax || /[<>]/.test(title))
        throw new Error('Use at most 100 characters without < or > for YouTube.');
      const key = JSON.stringify([s.profile, user.userId, channel, video, title]);
      if (!manualVideo && key === last) {
        message = 'Linked to live video ' + video + '. Waiting for a new Twitch title.';
        return;
      }
      // Query by exact ID. A scheduled broadcast can have a chat already.
      const data = await api.youtube('GET', '/videos?part=snippet,liveStreamingDetails&id=' + video);
      if (!current()) return;
      const item = data.items?.[0];
      const v = item?.snippet;
      if (item?.id !== video || v?.channelId !== channel)
        throw new Error('Check that the video belongs to your signed-in YouTube channel.');
      if (v.liveBroadcastContent !== 'live' || !item.liveStreamingDetails?.actualStartTime || item.liveStreamingDetails.actualEndTime)
        throw new Error('Waiting for video ' + video + ' to go live. Scheduled and ended videos stay unchanged.');
      if (!v.categoryId) throw new Error('Could not read the video category. Check YouTube.');
      if (v.title !== title) {
        await api.youtube('PUT', '/videos?part=snippet', videoTitleBody(video, v, title), current);
        if (!current()) return;
      }
      if (!manualVideo) last = key;
      retryAt = 0;
      message = (v.title === title ? 'Title already matches' : 'Updated title') + ' on live video ' + video + '.';
      return 'Updated';
    } catch (err) {
      if (!current()) return;
      const quota = err instanceof YouTubeApiError && err.reason === 'quotaExceeded';
      retryAt = Date.now() + (quota ? 30 * 60_000 : 60_000);
      message = quota ? 'YouTube quota used up. Retrying in 30 minutes.' :
        (err as Error).message + ' Retrying in a minute.';
      return 'Not changed: ' + message;
    }
  }

  async function check() {
    if (polling || !context().enabled || Date.now() < retryAt) return;
    polling = true;
    try { await serial(() => sync(snapshot())); }
    finally { polling = false; }
  }

  function change(profile: string, change: TitleChange) {
    const s = snapshot();
    return serial(async () => {
      if (profile !== s.profile || !s.current()) throw new Error('Profile or channel changed. Reopen Stream.');
      if (!s.enabled) return setTitle(change, s.current);
      const twitch = change.targets.includes('twitch');
      if (!twitch && change.targets.includes('youtube')) {
        return { youtube: await sync(s, change.title.trim(), true) ?? 'Channel changed. Reopen Stream.' };
      }
      const result = await setTitle({ ...change, targets: twitch ? ['twitch'] : [] }, s.current);
      if (result.twitch === 'Updated') result.youtube = await sync(s, change.title.trim()) ?? 'Link changed. Check Stream.';
      return result;
    });
  }

  function status() {
    const { enabled, profile } = context();
    return { profile, enabled, message: enabled ? message || 'Checking Twitch and YouTube…' : 'Title link is off.' };
  }
  return { reset, check, change, status };
}
