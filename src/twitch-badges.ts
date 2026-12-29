// Twitch chat badge images. Chat only says which badges a person has
// (e.g. "moderator/1,subscriber/12"); this turns those codes into pictures.
// Global badges are shared by every channel; each channel also has its own
// subscriber and bits badges. Signed in: the official API. Otherwise: the public
// GraphQL endpoint the Twitch website itself uses.
import type { BadgeIcon } from './types.ts';
import { helix, signedInUser } from './twitch-auth.ts';

const GQL_URL = 'https://gql.twitch.tv/gql';
const WEB_CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';
const GLOBAL_TTL_MS = 6 * 60 * 60 * 1000;

type BadgeSet = Map<string, Map<string, { title: string; url: string }>>; // set -> version -> badge

let globalBadges: BadgeSet = new Map();
let globalLoadedAt = 0;
let globalLoading: Promise<void> | null = null;
const channelBadges = new Map<string, BadgeSet>();

function add(set: BadgeSet, setId: string, version: string, title: string, url: string) {
  if (!setId || !version || !url) return;
  let versions = set.get(setId);
  if (!versions) set.set(setId, (versions = new Map()));
  versions.set(version, { title, url });
}

export async function gql(query: string, variables: Record<string, unknown> = {}, signal?: AbortSignal): Promise<any> {
  const res = await fetch(GQL_URL, {
    method: 'POST',
    signal,
    headers: { 'Client-Id': WEB_CLIENT_ID, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`Twitch answered ${res.status}`);
  return (await res.json())?.data;
}

// Like badges, chat photos must also work without a Twitch sign-in.
export async function twitchAvatars(ids: string[]): Promise<Record<string, string>> {
  const photos: Record<string, string> = {};
  if (signedInUser()) {
    try {
      const users = await helix('GET', '/users?' + ids.map(id => 'id=' + id).join('&'));
      for (const user of users.data) {
        if (user.profile_image_url) photos[user.id] = user.profile_image_url;
      }
      return photos;
    } catch {
      // Fall through to the public lookup.
    }
  }
  const data = await gql('query($ids: [ID!]!) { users(ids: $ids) { id profileImageURL(width: 70) } }', { ids });
  for (const user of data?.users ?? []) {
    if (user?.profileImageURL) photos[user.id] = user.profileImageURL;
  }
  return photos;
}

const GQL_BADGE = 'setID version title imageURL(size: DOUBLE)';

function fromGql(list: any[] | undefined): BadgeSet {
  const set: BadgeSet = new Map();
  for (const b of list ?? []) add(set, b?.setID, b?.version, b?.title ?? '', b?.imageURL ?? '');
  return set;
}

function fromHelix(data: any): BadgeSet {
  const set: BadgeSet = new Map();
  for (const s of data?.data ?? []) {
    for (const v of s?.versions ?? []) {
      add(set, s.set_id, v.id, v.title ?? '', v.image_url_2x ?? v.image_url_1x ?? '');
    }
  }
  return set;
}

async function loadGlobal(): Promise<void> {
  if (signedInUser()) {
    try {
      globalBadges = fromHelix(await helix('GET', '/chat/badges/global'));
      globalLoadedAt = Date.now();
      return;
    } catch {
      /* fall back to the no-login route */
    }
  }
  const data = await gql(`{ badges { ${GQL_BADGE} } }`);
  globalBadges = fromGql(data?.badges);
  globalLoadedAt = Date.now();
}

async function loadChannel(channel: string): Promise<BadgeSet> {
  if (signedInUser()) {
    try {
      const users = await helix('GET', `/users?login=${encodeURIComponent(channel)}`);
      const id = users?.data?.[0]?.id;
      if (id) return fromHelix(await helix('GET', `/chat/badges?broadcaster_id=${id}`));
    } catch {
      /* fall back to the no-login route */
    }
  }
  const data = await gql(`query($login: String!) { user(login: $login) { broadcastBadges { ${GQL_BADGE} } } }`, {
    login: channel,
  });
  return fromGql(data?.user?.broadcastBadges);
}

/** Loads (or refreshes) the badge pictures for a channel. Safe to call on every connect. */
export async function loadTwitchBadges(channel: string): Promise<void> {
  const jobs: Promise<unknown>[] = [];
  if (Date.now() - globalLoadedAt > GLOBAL_TTL_MS) {
    globalLoading ??= loadGlobal().finally(() => (globalLoading = null));
    jobs.push(globalLoading);
  }
  jobs.push(loadChannel(channel).then((set) => channelBadges.set(channel, set)));
  const results = await Promise.allSettled(jobs);
  const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
  if (failed) throw failed.reason;
}

function lookup(channel: string, setId: string, version: string) {
  const own = channelBadges.get(channel)?.get(setId);
  const global = globalBadges.get(setId);
  const exact = own?.get(version) ?? global?.get(version);
  if (exact) return exact;
  // A channel without a picture for this exact sub length: use its nearest lower one.
  for (const versions of [own, global]) {
    if (!versions?.size) continue;
    const n = Number(version);
    const lower = [...versions.keys()]
      .map(Number)
      .filter((v) => Number.isFinite(v) && v <= n)
      .sort((a, b) => b - a)[0];
    if (lower !== undefined) return versions.get(String(lower));
  }
  return undefined;
}

/**
 * Turns the `badges` and `badge-info` chat tags into pictures, in the order Twitch sends them.
 * badge-info carries exact months for subscribers ("subscriber/14"), shown in the tooltip.
 */
export function twitchBadgeIcons(channel: string, badgesTag?: string, badgeInfoTag?: string): BadgeIcon[] {
  if (!badgesTag) return [];
  const info = new Map<string, string>();
  for (const pair of (badgeInfoTag ?? '').split(',')) {
    const [k, v] = pair.split('/');
    if (k && v) info.set(k, v);
  }
  const out: BadgeIcon[] = [];
  for (const pair of badgesTag.split(',')) {
    const [setId, version = '1'] = pair.split('/');
    if (!setId) continue;
    const badge = lookup(channel, setId, version);
    if (!badge) continue;
    let title = badge.title || setId;
    const months = info.get(setId);
    if (months && (setId === 'subscriber' || setId === 'founder')) {
      title += ` (${months} month${months === '1' ? '' : 's'})`;
    }
    out.push({ id: setId, title, url: badge.url });
  }
  return out;
}
