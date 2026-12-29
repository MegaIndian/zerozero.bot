import { gql } from './twitch-badges.ts';
import { normalizeTwitchChannel } from './twitch.ts';

type Emote = [code: string, url: string];
const bttv = 'https://api.betterttv.net/3/cached';
const ffz = 'https://api.frankerfacez.com/v1';
const seven = 'https://7tv.io/v3';
const cache = new Map<string, { until: number; result: Promise<{ items: Emote[]; partial: boolean }> }>();

async function catalog(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
  // A channel without a set is normal, even for a working provider.
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Could not load emotes.');
  return response.json();
}

// Only build URLs on known CDNs. Provider metadata is never HTML or CSS.
function entries(items: any[], provider: '7TV' | 'BTTV' | 'FFZ'): Emote[] {
  const out: Emote[] = [];
  if (!Array.isArray(items)) return out;
  for (const e of items) {
    const code = provider === 'BTTV' ? e?.code : e?.name;
    if (typeof code !== 'string' || !/^[^\s\x00-\x1f]{1,100}$/.test(code) || !/^[a-z0-9]{1,48}$/i.test(String(e.id ?? ''))) continue;
    if (provider === '7TV') out.push([code, 'https://cdn.7tv.app/emote/' + e.id + '/2x.webp']);
    else if (provider === 'BTTV') out.push([code, 'https://cdn.betterttv.net/emote/' + e.id + '/2x']);
    else {
      const size = e.urls?.[2] ? 2 : 1;
      out.push([code, 'https://cdn.frankerfacez.com/emote/' + e.id + '/' + size]);
    }
  }
  return out;
}

async function load(login: string) {
  // FFZ's room includes the Twitch account ID, even without a Twitch sign-in.
  const room = catalog(login ? ffz + '/room/' + login : ffz + '/set/global');
  const id = login ? room.catch(() => null).then(async data => {
    const value = data?.room?.twitch_id ?? (await gql(
      'query($login: String!) { user(login: $login) { id } }', { login }, AbortSignal.timeout(4000),
    ))?.user?.id;
    return /^\d+$/.test(String(value)) ? value : null;
  }) : Promise.resolve(null);

  // Merge in a fixed order even when requests finish out of order. Aliases win
  // over global names in the page. Native Twitch images are already separate.
  const results = await Promise.allSettled([
    room.then(data => {
      const sets = login ? [data?.room?.set] : data?.default_sets ?? [];
      return sets.flatMap((key: number) => entries(data?.sets?.[key]?.emoticons, 'FFZ'));
    }),
    id.then(async value => {
      if (login && !value) return [];
      const data = await catalog(bttv + (login ? '/users/twitch/' + value : '/emotes/global'));
      return entries(login ? [...(data?.sharedEmotes ?? []), ...(data?.channelEmotes ?? [])] : data, 'BTTV');
    }),
    id.then(async value => {
      if (login && !value) return [];
      const data = await catalog(seven + (login ? '/users/twitch/' + value : '/emote-sets/global'));
      return entries(login ? data?.emote_set?.emotes : data?.emotes, '7TV');
    }),
  ]);
  const partial = results.some(r => r.status === 'rejected');
  const items = results.flatMap(r => r.status === 'fulfilled' ? r.value : []);
  return { partial, items: [...new Map<string, string>(items)] };
}

function cached(login: string) {
  const previous = cache.get(login);
  if (previous && previous.until > Date.now()) return previous.result;
  const entry = { until: Infinity, result: load(login).then(result => {
    entry.until = Date.now() + (result.partial ? 60_000 : 15 * 60_000);
    return result;
  }) };
  cache.set(login, entry);
  if (cache.size > 40) cache.delete(cache.keys().next().value!);
  return entry.result;
}

export async function chatEmotes(channel: string) {
  const login = normalizeTwitchChannel(channel);
  const [global, local] = await Promise.all([cached(''), /^[a-z0-9_]{1,25}$/.test(login) ? cached(login) : null]);
  return { global: global.items, channel: local?.items ?? [], partial: global.partial || !!local?.partial };
}
