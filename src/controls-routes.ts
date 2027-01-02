// HTTP routes for stream controls and YouTube sign-in. Kept out of server.ts so the
// feature lives in one place. Changes must pass the server's allowedChange() check.
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  cancelYouTubeLogin,
  signOutYouTube,
  startYouTubeLogin,
  youtubeAuthState,
} from './google-auth.ts';
import {
  CONTROL_LIMITS,
  currentPolls,
  endPoll,
  getStreamInfo,
  searchTwitchCategories,
  startPoll,
  TWITCH_CONTROL_SCOPES,
  type Target,
} from './stream-controls.ts';
import { hasScope, signedInUser } from './twitch-auth.ts';
import type { titleLink } from './title-link.ts';

type Helpers = {
  link: ReturnType<typeof titleLink>;
  allowedChange: (req: IncomingMessage) => boolean;
  readBody: (req: IncomingMessage) => Promise<string>;
  sendJson: (res: ServerResponse, status: number, body: unknown) => void;
};

const targetsFrom = (v: unknown): Target[] =>
  (Array.isArray(v) ? v : []).filter((t): t is Target => t === 'twitch' || t === 'youtube');

/** Returns true if it handled the request. */
export async function handleControls(req: IncomingMessage, res: ServerResponse, url: URL, h: Helpers): Promise<boolean> {
  const p = url.pathname;
  if (!p.startsWith('/api/controls') && !p.startsWith('/api/youtube/')) return false;

  if (req.method === 'GET') {
    if (p === '/api/controls') {
      h.sendJson(res, 200, {
        limits: CONTROL_LIMITS,
        twitch: { signedIn: !!signedInUser(), hasControlScopes: TWITCH_CONTROL_SCOPES.every(hasScope) },
        youtube: youtubeAuthState(),
        polls: currentPolls(),
      });
      return true;
    }
    if (p === '/api/controls/title-link') {
      h.sendJson(res, 200, h.link.status());
      return true;
    }
    if (p === '/api/controls/info') {
      h.sendJson(res, 200, await getStreamInfo(!h.link.status().enabled));
      return true;
    }
    if (p === '/api/controls/categories') {
      try {
        h.sendJson(res, 200, { categories: await searchTwitchCategories(url.searchParams.get('q') ?? '') });
      } catch (err) {
        h.sendJson(res, 400, { error: (err as Error).message });
      }
      return true;
    }
    if (p === '/api/youtube/auth') {
      h.sendJson(res, 200, youtubeAuthState());
      return true;
    }
  }

  if (!h.allowedChange(req)) {
    h.sendJson(res, 403, { error: 'Not allowed.' });
    return true;
  }
  const body = JSON.parse((await h.readBody(req)) || '{}');
  try {
    switch (p) {
      case '/api/youtube/login':
        h.sendJson(res, 200, await startYouTubeLogin());
        return true;
      case '/api/youtube/cancel':
        cancelYouTubeLogin();
        h.sendJson(res, 200, youtubeAuthState());
        return true;
      case '/api/youtube/logout':
        await signOutYouTube();
        h.sendJson(res, 200, youtubeAuthState());
        return true;
      case '/api/controls/title':
        if (body.linked !== undefined && body.linked !== h.link.status().enabled)
          throw new Error('Title link changed. Reopen Stream before updating.');
        h.sendJson(res, 200, {
          result: await h.link.change(body.profile, {
            title: String(body.title ?? ''),
            targets: targetsFrom(body.targets),
            twitchCategoryId: body.twitchCategoryId ? String(body.twitchCategoryId) : undefined,
          }),
        });
        return true;
      case '/api/controls/poll/start':
        h.sendJson(res, 200, {
          polls: await startPoll({
            question: String(body.question ?? ''),
            options: Array.isArray(body.options) ? body.options.map(String) : [],
            durationSeconds: Number(body.durationSeconds),
            targets: targetsFrom(body.targets),
          }),
        });
        return true;
      case '/api/controls/poll/end':
        h.sendJson(res, 200, { polls: await endPoll() });
        return true;
    }
  } catch (err) {
    h.sendJson(res, 400, { error: (err as Error).message });
    return true;
  }
  h.sendJson(res, 404, { error: 'Unknown request.' });
  return true;
}
