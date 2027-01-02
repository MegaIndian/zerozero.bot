// Stream controls: change the stream title (and Twitch category), and run polls,
// on Twitch, YouTube or both at once.
//
// Twitch uses your main Twitch sign-in (permissions channel:manage:broadcast and
// channel:manage:polls). YouTube uses the Google sign-in in google-auth.ts.
// YouTube polls have no timer of their own, so the app closes them when time is up.
import { hasScope, helix, signedInUser } from './twitch-auth.ts';
import { youtube, youtubeSignedIn, YouTubeApiError } from './google-auth.ts';
import type { Emit } from './types.ts';

export type Target = 'twitch' | 'youtube';

export const CONTROL_LIMITS = {
  twitchTitleMax: 140,
  youtubeTitleMax: 100,
  // Twitch: 2-5 choices, question 60, choice 25. YouTube: 2-4 options, question 100, option 35.
  // A poll on both uses the stricter of each.
  poll: {
    twitch: { questionMax: 60, optionMax: 25, minOptions: 2, maxOptions: 5 },
    youtube: { questionMax: 100, optionMax: 35, minOptions: 2, maxOptions: 4 },
  },
  minDuration: 15,
  maxDuration: 1800,
};

export const TWITCH_CONTROL_SCOPES = ['channel:manage:broadcast', 'channel:manage:polls'];

// ---------- Errors in plain words ----------

function twitchFriendly(err: unknown): string {
  const e = err as { status?: number; message?: string };
  if (e.status === 401 || /scope|missing/i.test(e.message ?? '')) {
    return 'Twitch needs new permissions for this. Disconnect Twitch and connect again.';
  }
  if (e.status === 403) return 'Twitch said no: polls need an Affiliate or Partner channel.';
  return e.message || 'Twitch request failed.';
}

function youtubeFriendly(err: unknown): string {
  const e = err as YouTubeApiError;
  if (e.reason === 'quotaExceeded') return "YouTube's daily limit for the app is used up. It resets at midnight Pacific time.";
  if (e.reason === 'liveChatEnded' || e.reason === 'liveChatNotFound') return 'The YouTube live chat has ended.';
  if (e.reason === 'preconditionCheckFailed') return 'A YouTube poll is already running. End it first.';
  if (e.status === 401) return 'Connect your YouTube account first.';
  return e.message || 'YouTube request failed.';
}

const twitchReady = () => {
  if (!signedInUser()) throw new Error('Connect your Twitch account first (Predictions → Connect Twitch).');
  if (!TWITCH_CONTROL_SCOPES.every(hasScope)) {
    throw new Error('Twitch needs new permissions for titles and polls. Disconnect Twitch and connect again.');
  }
  return signedInUser()!;
};
const youtubeReady = () => {
  if (!youtubeSignedIn()) throw new Error('Connect your YouTube account first.');
};

// ---------- Titles ----------

export interface StreamInfo {
  twitch?: { title: string; categoryId: string; categoryName: string } | { error: string };
  youtube?: { title: string; videoId: string; live: boolean } | { error: string } | null;
}

/** Your current live (or next scheduled) YouTube broadcast. */
async function youtubeBroadcast(): Promise<{ videoId: string; title: string; liveChatId: string; live: boolean } | null> {
  for (const status of ['active', 'upcoming']) {
    const data = await youtube('GET', `/liveBroadcasts?part=snippet&broadcastStatus=${status}&broadcastType=all&maxResults=1`);
    const b = data.items?.[0];
    if (b) return { videoId: b.id, title: b.snippet?.title ?? '', liveChatId: b.snippet?.liveChatId ?? '', live: status === 'active' };
  }
  return null;
}

export async function getStreamInfo(includeYouTube = true): Promise<StreamInfo> {
  const info: StreamInfo = {};
  const user = signedInUser();
  if (user) {
    try {
      const d = await helix('GET', `/channels?broadcaster_id=${user.userId}`);
      const c = d.data?.[0] ?? {};
      info.twitch = { title: c.title ?? '', categoryId: c.game_id ?? '', categoryName: c.game_name ?? '' };
    } catch (err) {
      info.twitch = { error: twitchFriendly(err) };
    }
  }
  if (includeYouTube && youtubeSignedIn()) {
    try {
      const b = await youtubeBroadcast();
      info.youtube = b ? { title: b.title, videoId: b.videoId, live: b.live } : null;
    } catch (err) {
      info.youtube = { error: youtubeFriendly(err) };
    }
  }
  return info;
}

export async function searchTwitchCategories(query: string): Promise<{ id: string; name: string }[]> {
  if (!signedInUser() || !query.trim()) return [];
  const d = await helix('GET', `/search/categories?first=8&query=${encodeURIComponent(query.trim())}`);
  return (d.data ?? []).map((c: any) => ({ id: c.id, name: c.name }));
}

// videos.update replaces the writable snippet fields, including tags and languages.
export function videoTitleBody(id: string, v: any, title: string) {
  return {
    id,
    snippet: {
      title,
      categoryId: v.categoryId,
      description: v.description ?? '',
      tags: v.tags ?? [],
      ...(v.defaultLanguage ? { defaultLanguage: v.defaultLanguage } : {}),
      ...(v.defaultAudioLanguage ? { defaultAudioLanguage: v.defaultAudioLanguage } : {}),
    },
  };
}

export interface TitleChange {
  title: string;
  targets: Target[];
  twitchCategoryId?: string;
}

/** Changes the title on each chosen platform; reports each result separately. */
export async function setTitle(change: TitleChange, current = () => true): Promise<Record<Target, string | undefined>> {
  const title = String(change.title ?? '').trim();
  if (!title) throw new Error('Type a title.');
  if (!change.targets?.length) throw new Error('Pick Twitch, YouTube or both.');
  const result: Record<Target, string | undefined> = { twitch: undefined, youtube: undefined };

  if (change.targets.includes('twitch')) {
    try {
      if (title.length > CONTROL_LIMITS.twitchTitleMax) throw new Error(`Twitch titles can be at most ${CONTROL_LIMITS.twitchTitleMax} characters.`);
      const user = twitchReady();
      await helix('PATCH', `/channels?broadcaster_id=${user.userId}`, {
        title,
        ...(change.twitchCategoryId ? { game_id: change.twitchCategoryId } : {}),
      });
      result.twitch = 'Updated';
    } catch (err) {
      result.twitch = `Not changed: ${err instanceof Error && !('status' in err) ? err.message : twitchFriendly(err)}`;
    }
  }

  if (change.targets.includes('youtube')) {
    try {
      if (title.length > CONTROL_LIMITS.youtubeTitleMax) throw new Error(`YouTube titles can be at most ${CONTROL_LIMITS.youtubeTitleMax} characters.`);
      youtubeReady();
      const b = await youtubeBroadcast();
      if (!b) throw new Error('No live or scheduled YouTube stream found.');
      // videos.update clears description and tags unless they are sent back, so send the current ones.
      const v = (await youtube('GET', `/videos?part=snippet&id=${b.videoId}`)).items?.[0]?.snippet;
      if (!v) throw new Error('Could not read the YouTube stream.');
      if (!current()) throw new Error('Channel changed. Reopen Stream.');
      await youtube('PUT', '/videos?part=snippet', videoTitleBody(b.videoId, v, title), current);
      result.youtube = 'Updated';
    } catch (err) {
      result.youtube = `Not changed: ${err instanceof YouTubeApiError ? youtubeFriendly(err) : (err as Error).message}`;
    }
  }
  return result;
}

// ---------- Polls ----------

export interface PollOption {
  title: string;
  votes: number | null;
}

export interface Poll {
  id: string;
  question: string;
  options: PollOption[];
  status: 'ACTIVE' | 'ENDED';
  endsAt: number;
  error?: string;
}

export interface PollEvent {
  type: 'poll';
  twitch: Poll | null;
  youtube: Poll | null;
}

let emit: Emit = () => {};
const polls: { twitch: Poll | null; youtube: Poll | null } = { twitch: null, youtube: null };
let twitchTimer: NodeJS.Timeout | undefined;
let youtubeEndTimer: NodeJS.Timeout | undefined;
let youtubePoll: { messageId: string } | null = null;

const publish = () => emit({ type: 'poll', twitch: polls.twitch, youtube: polls.youtube } as any);
export const currentPolls = () => ({ type: 'poll', twitch: polls.twitch, youtube: polls.youtube }) as PollEvent;

export function initStreamControls(emitter: Emit) {
  emit = emitter;
}

export interface NewPoll {
  question: string;
  options: string[];
  durationSeconds: number;
  targets: Target[];
}

/** Checks a poll against the limits of every chosen platform. */
export function checkPoll(p: NewPoll): string | null {
  const q = String(p.question ?? '').trim();
  const options = (p.options ?? []).map((o) => String(o).trim()).filter(Boolean);
  const targets = (p.targets ?? []).filter((t) => t === 'twitch' || t === 'youtube');
  if (!targets.length) return 'Pick Twitch, YouTube or both.';
  if (!q) return 'Type the poll question.';
  for (const t of targets) {
    const L = CONTROL_LIMITS.poll[t];
    const name = t === 'twitch' ? 'Twitch' : 'YouTube';
    if (q.length > L.questionMax) return `${name} poll questions can be at most ${L.questionMax} characters.`;
    if (options.length < L.minOptions) return 'Add at least two answers.';
    if (options.length > L.maxOptions) return `${name} polls allow at most ${L.maxOptions} answers.`;
    if (options.some((o) => o.length > L.optionMax)) return `${name} poll answers can be at most ${L.optionMax} characters.`;
  }
  if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) return 'Two answers are the same.';
  const d = Number(p.durationSeconds);
  if (!Number.isInteger(d) || d < CONTROL_LIMITS.minDuration || d > CONTROL_LIMITS.maxDuration) {
    return 'Poll time must be 15 seconds to 30 minutes.';
  }
  return null;
}

function twitchPollFrom(p: any): Poll {
  const start = new Date(p.started_at).getTime();
  return {
    id: p.id,
    question: p.title,
    options: (p.choices ?? []).map((c: any) => ({ title: c.title, votes: c.votes ?? 0 })),
    status: p.status === 'ACTIVE' ? 'ACTIVE' : 'ENDED',
    endsAt: start + Number(p.duration) * 1000,
  };
}

function scheduleTwitchRefresh() {
  clearTimeout(twitchTimer);
  if (polls.twitch?.status !== 'ACTIVE') return;
  twitchTimer = setTimeout(refreshTwitchPoll, 3000);
}

async function refreshTwitchPoll() {
  const user = signedInUser();
  if (!user || !polls.twitch) return;
  try {
    const d = await helix('GET', `/polls?broadcaster_id=${user.userId}&id=${polls.twitch.id}`);
    if (d.data?.[0]) polls.twitch = twitchPollFrom(d.data[0]);
    publish();
  } catch {
    /* try again next tick */
  }
  scheduleTwitchRefresh();
}

function youtubePollFrom(msg: any, fallback: Poll): Poll {
  const pd = msg?.snippet?.pollDetails;
  if (!pd) return fallback;
  return {
    ...fallback,
    id: msg.id ?? fallback.id,
    options: (pd.metadata?.options ?? []).map((o: any) => ({
      title: o.optionText,
      votes: o.tally != null ? Number(o.tally) : null,
    })),
    status: pd.status === 'closed' ? 'ENDED' : 'ACTIVE',
  };
}

async function closeYouTubePoll(): Promise<void> {
  clearTimeout(youtubeEndTimer);
  if (!youtubePoll || !polls.youtube || polls.youtube.status !== 'ACTIVE') return;
  try {
    const msg = await youtube(
      'POST',
      `/liveChat/messages/transition?id=${encodeURIComponent(youtubePoll.messageId)}&status=closed&part=snippet`,
    );
    polls.youtube = { ...youtubePollFrom(msg, polls.youtube), status: 'ENDED' };
  } catch (err) {
    polls.youtube = { ...polls.youtube, status: 'ENDED', error: youtubeFriendly(err) };
  }
  youtubePoll = null;
  publish();
}

/** Starts the poll on each chosen platform; one failing doesn't stop the other. */
export async function startPoll(p: NewPoll): Promise<PollEvent> {
  const problem = checkPoll(p);
  if (problem) throw new Error(problem);
  const question = p.question.trim();
  const options = p.options.map((o) => String(o).trim()).filter(Boolean);
  const duration = Number(p.durationSeconds);
  const endsAt = Date.now() + duration * 1000;
  const errors: string[] = [];

  if (p.targets.includes('twitch')) {
    try {
      const user = twitchReady();
      if (polls.twitch?.status === 'ACTIVE') throw new Error('A Twitch poll is already running. End it first.');
      const d = await helix('POST', '/polls', {
        broadcaster_id: user.userId,
        title: question,
        choices: options.map((title) => ({ title })),
        duration,
      });
      polls.twitch = twitchPollFrom(d.data[0]);
      scheduleTwitchRefresh();
    } catch (err) {
      errors.push(`Twitch: ${err instanceof Error && !('status' in err) ? err.message : twitchFriendly(err)}`);
    }
  }

  if (p.targets.includes('youtube')) {
    try {
      youtubeReady();
      if (polls.youtube?.status === 'ACTIVE') throw new Error('A YouTube poll is already running. End it first.');
      const b = await youtubeBroadcast();
      if (!b?.live || !b.liveChatId) throw new Error('YouTube polls need a live stream with chat on.');
      const msg = await youtube('POST', '/liveChat/messages?part=snippet', {
        snippet: {
          liveChatId: b.liveChatId,
          type: 'pollEvent',
          pollDetails: { metadata: { questionText: question, options: options.map((optionText) => ({ optionText })) } },
        },
      });
      youtubePoll = { messageId: msg.id };
      polls.youtube = youtubePollFrom(msg, {
        id: msg.id,
        question,
        options: options.map((title) => ({ title, votes: null })),
        status: 'ACTIVE',
        endsAt,
      });
      polls.youtube.endsAt = endsAt;
      youtubeEndTimer = setTimeout(closeYouTubePoll, duration * 1000);
    } catch (err) {
      errors.push(`YouTube: ${err instanceof YouTubeApiError ? youtubeFriendly(err) : (err as Error).message}`);
    }
  }

  publish();
  if (errors.length && errors.length === p.targets.length) throw new Error(errors.join(' '));
  return { ...currentPolls(), ...(errors.length ? { error: errors.join(' ') } : {}) } as PollEvent;
}

/** Ends the running poll early on every platform it is on. */
export async function endPoll(): Promise<PollEvent> {
  const user = signedInUser();
  if (polls.twitch?.status === 'ACTIVE' && user) {
    try {
      const d = await helix('PATCH', '/polls', { broadcaster_id: user.userId, id: polls.twitch.id, status: 'TERMINATED' });
      if (d.data?.[0]) polls.twitch = twitchPollFrom(d.data[0]);
    } catch (err) {
      polls.twitch = { ...polls.twitch, error: twitchFriendly(err) };
    }
    clearTimeout(twitchTimer);
  }
  await closeYouTubePoll();
  publish();
  return currentPolls();
}
