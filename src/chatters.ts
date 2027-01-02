// Only publish complete snapshots. Twitch may move accounts between pages
// during a scan, and its total is not a stable pagination boundary.
import { DESK_SCOPES, hasScope, helix, signedInUser, TwitchApiError } from './twitch-auth.ts';

const twitch = { hasScope, helix, signedInUser };
const access = 'To see chat connections, allow the viewer list in Twitch desk → Access.';
const unavailable = 'Twitch chat connections are unavailable. Retrying automatically.';

export async function getChatters(owner: string, api = twitch): Promise<Array<{ login: string; name: string; uid?: string }>> {
  const moderator = api.signedInUser()?.userId;
  if (!moderator || !api.hasScope(DESK_SCOPES.chatters)) throw new Error(access);
  if (!owner) throw new Error(unavailable);
  const query = new URLSearchParams({ broadcaster_id: owner, moderator_id: moderator, first: '1000' });
  const accounts = new Map<string, { login: string; name: string; uid?: string }>();
  const cursors = new Set<string>();
  const signal = AbortSignal.timeout(25_000);
  for (;;) {
    let page;
    try {
      page = await api.helix('GET', '/chat/chatters?' + query, undefined, signal);
    } catch (error) {
      if (error instanceof TwitchApiError) {
        if (error.status === 401) throw new Error(access);
        if (error.status === 403) throw new Error('Chat connections require broadcaster or moderator access.');
        if (error.status === 429) throw new Error('Twitch is limiting requests. Retrying automatically.');
      }
      throw new Error(unavailable);
    }
    if (api.signedInUser()?.userId !== moderator || !api.hasScope(DESK_SCOPES.chatters)) throw new Error(access);
    if (signal.aborted || !Array.isArray(page?.data) || !page.pagination ||
        typeof page.pagination !== 'object' || Array.isArray(page.pagination)) throw new Error(unavailable);
    for (const row of page.data) {
      if (typeof row?.user_login !== 'string' || !/^[a-z0-9_]+$/i.test(row.user_login)) throw new Error(unavailable);
      const login = row.user_login.toLowerCase();
      accounts.set(login, { login, name: typeof row.user_name === 'string' && row.user_name || login,
        ...(typeof row.user_id === 'string' && row.user_id ? { uid: row.user_id } : {}) });
    }
    const cursor = page.pagination.cursor;
    if (cursor === undefined || cursor === '') break;
    if (typeof cursor !== 'string' || cursors.has(cursor)) throw new Error(unavailable);
    cursors.add(cursor);
    query.set('after', cursor);
  }
  return [...accounts.values()];
}
