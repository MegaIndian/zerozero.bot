import { activeProfile } from './profiles.ts';
import type { Settings } from './settings.ts';
import { normalizeTwitchChannel } from './twitch.ts';
import { youtubeLiveUrl } from './youtube.ts';

// Configured destinations are a constraint, never proof that the mic was on air.
let channels: () => Settings | null = () => null;
export function setSpeechChannels(read: () => Settings | null) {
  channels = read;
}

export function speechSource() {
  const s = channels();
  const twitch = normalizeTwitchChannel(s?.twitchChannel ?? '');
  const youtube = youtubeLiveUrl(s?.youtubeChannel ?? '')?.match(/\/(?:channel\/)?(@?[\w.-]+)\/live$/)?.[1];
  return {
    profile: activeProfile().id,
    twitch: /^\w{1,25}$/.test(twitch) ? twitch : '',
    youtube: youtube ?? '', // Video links can't establish a channel.
  };
}
