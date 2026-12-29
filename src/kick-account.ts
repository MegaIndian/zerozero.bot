// One opt-in Kick account. Only opaque session IDs and public channel names
// leave the local server. Register a personal developer app for this callback.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { loadProtectedSecret as loadSecret, saveSecret, deleteSecret } from './secrets.ts';
import { findBanned } from './banned-words.ts';
import { kickSlug } from './extra-chat.ts';
import type { KickContext } from './kick-tools.ts';

const api = 'https://api.kick.com/public/v1';
const auth = 'https://id.kick.com/oauth';
const account = 'kick-owner';
const scopes = ['channel:read', 'chat:write'];
const modScopes = ['moderation:ban', 'moderation:chat_message:manage'];
const random = () => randomBytes(32).toString('base64url');
type Context = () => KickContext;
type Client = { client_id: string; client_secret: string };
type Grant = Client & { access: string; refresh: string; expires: number; moderate: boolean };
type Owner = Grant & { userId: number; channel: string };
type Pending = Client & { state: string; verifier: string; redirect: string; expires: number;
  profile: string; channel: string; moderate: boolean };
class KickError extends Error { name = 'KickError'; }

function validId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function kickAccount(deps = { fetch, loadSecret, saveSecret, deleteSecret }) {
  let pending: Pending | undefined;
  let expiry: NodeJS.Timeout | undefined;
  let owner: Owner | null | undefined;
  let session = randomUUID();
  let working = false;
  const client = (credentials: Client) => ({ client_id: credentials.client_id, client_secret: credentials.client_secret });
  async function load() {
    if (owner !== undefined) return;
    const value = await deps.loadSecret(account);
    owner = value ? JSON.parse(value) : null;
  }
  async function save(next: Owner) {
    await deps.saveSecret(account, JSON.stringify(next));
    owner = next;
  }
  async function token(app: Client, extra: Record<string, string>, moderate: boolean): Promise<Grant> {
    const res = await deps.fetch(auth + '/token', {
      method: 'POST', body: new URLSearchParams({ ...client(app), ...extra }),
      redirect: 'error', signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) throw new KickError('Kick declined the connection. Check the developer app and reconnect.');
    const data = await res.json();
    if (!data.access_token || !data.refresh_token || !(Number(data.expires_in) > 0)) throw new KickError('Incomplete Kick authorization.');
    const granted = typeof data.scope === 'string' ? data.scope.split(/\s+/).filter(Boolean) : [];
    if (granted.length && !scopes.every(scope => granted.includes(scope))) throw new KickError('Kick chat permission was not granted.');
    return { ...client(app), access: data.access_token, refresh: data.refresh_token,
      expires: Date.now() + Number(data.expires_in) * 1000,
      moderate: moderate && (granted.length ? modScopes.every(scope => granted.includes(scope)) : extra.grant_type === 'refresh_token') };
  }
  async function call(grant: Grant, method: string, path: string, body?: object) {
    const res = await deps.fetch(api + path, {
      method, headers: { Authorization: 'Bearer ' + grant.access, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined, redirect: 'error', signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) throw new KickError(res.status === 401 || res.status === 403
      ? 'Kick denied access. Reconnect with the required permissions.' : 'Kick did not confirm the action. Check Kick before retrying.');
    return res.status === 204 ? null : (await res.json()).data;
  }
  function check(context: Context, profile: string, channel: string) {
    const current = context();
    if (!profile || current.profile !== profile || kickSlug(current.channel) !== channel)
      throw new KickError('The profile or Kick channel changed. Reopen Kick.');
    return current;
  }
  async function exclusive<T>(fn: () => Promise<T>) {
    if (working) throw new KickError('Another Kick request is still running. Wait for it to finish.');
    working = true;
    try { return await fn(); } finally { working = false; }
  }
  function callback(url: URL, context: Context) {
    return exclusive(async () => {
      const p = pending;
      if (!p || url.searchParams.get('state') !== p.state || p.expires <= Date.now()) throw new KickError('Invalid or expired Kick connection. Try connecting again.');
      pending = undefined;
      clearTimeout(expiry);
      check(context, p.profile, p.channel);
      const code = url.searchParams.get('code');
      if (!code) throw new KickError('Kick authorization cancelled.');
      const grant = await token(p, { grant_type: 'authorization_code', code, code_verifier: p.verifier, redirect_uri: p.redirect }, p.moderate);
      const channel = (await call(grant, 'GET', '/channels'))?.[0];
      // With no filter, Kick returns only the authenticated channel. Never
      // let client-supplied IDs or a third-party feed choose a destination.
      if (channel?.slug?.toLowerCase() !== p.channel || !validId(channel.broadcaster_user_id))
        throw new KickError('Sign in as the owner of the Kick channel saved in Channels.');
      check(context, p.profile, p.channel);
      await save({ ...grant, userId: channel.broadcaster_user_id, channel: p.channel });
      session = randomUUID();
    });
  }
  function request(body: any, context: Context, port: number) {
    return exclusive(async () => {
      const channel = kickSlug(context().channel);
      const profile = body?.profile;
      check(context, profile, channel);
      const redirect = 'http://127.0.0.1:' + port + '/kick/callback';
      await load();
      check(context, profile, channel);
      if (body.action === 'status') return {
        session, redirect, channel, connected: !!owner && owner.channel === channel, account: owner?.channel,
        moderate: !!owner?.moderate && owner.channel === channel,
      };
      if (body.session !== session) throw new KickError('Kick account changed. Reopen Kick.');
      if (body.action === 'disconnect') {
        pending = undefined;
        clearTimeout(expiry);
        await deps.deleteSecret(account);
        if (await deps.loadSecret(account)) throw new KickError('Unable to clear the connection. Check protected storage.');
        owner = null;
        session = randomUUID();
        return { disconnected: true };
      }
      if (!channel || channel.length > 25) throw new KickError('Save a valid Kick channel under Channels.');
      if (body.action === 'connect') {
        const app = !body.clientId && !body.secret && owner ? client(owner) :
          { client_id: String(body.clientId || '').trim(), client_secret: String(body.secret || '').trim() };
        if (![app.client_id, app.client_secret].every(s => /^[!-~]{1,512}$/.test(s))) throw new KickError('Enter your Kick app client ID and secret.');
        const moderate = body.moderate === true;
        const state = random(), verifier = random();
        pending = { ...app, state, verifier, redirect, expires: Date.now() + 600000, profile, channel, moderate };
        clearTimeout(expiry);
        expiry = setTimeout(() => { pending = undefined; }, 600000);
        expiry.unref();
        return { url: auth + '/authorize?' + new URLSearchParams({ client_id: app.client_id, redirect_uri: redirect,
          response_type: 'code', state, scope: [...scopes, ...(moderate ? modScopes : [])].join(' '),
          code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' }) };
      }
      if (!owner || owner.channel !== channel || body.destination !== channel || body.sender !== owner.channel)
        throw new KickError('Reconnect as the owner of the configured Kick channel.');
      if (owner.expires <= Date.now() + 60000) {
        const next = await token(owner, { grant_type: 'refresh_token', refresh_token: owner.refresh }, owner.moderate);
        await save({ ...owner, ...next });
      }
      const current = check(context, profile, channel);
      const target = current.messages.find(m => m.type === 'chat' && m.platform === 'kick' && m.id === body.id);
      const messageId = target?.type === 'chat' && /^kick-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(target.id)
        ? target.id.slice(5) : undefined;
      if (body.action === 'send') {
        const text = typeof body.message === 'string' ? body.message.trim() : '';
        if (!current.send || !text || text.length > 500 || /[\x00-\x1f\x7f]/.test(text) || body.replyTo)
          throw new KickError('Use the main chat composer with a message of 1 to 500 characters.');
        if (findBanned(text)) throw new KickError('Not sent. Your message includes a word on the banned list.');
        const result = await call(owner, 'POST', '/chat', { type: 'user', broadcaster_user_id: owner.userId, content: text });
        if (result?.is_sent !== true) throw new KickError('Kick did not confirm your message. Check chat before retrying.');
        return { sent: true };
      }
      if (!owner.moderate || target?.type !== 'chat' || !target.userId || target.user !== body.viewer ||
          !messageId || target.hidden || target.badges.includes('Streamer'))
        throw new KickError('Choose a recent Kick message and connect with moderation permission.');
      const userId = Number(target.userId);
      if (!validId(userId) || userId === owner.userId) throw new KickError('Choose a different viewer.');
      if (body.action === 'delete') {
        await call(owner, 'DELETE', '/chat/' + messageId);
      } else {
        if (!['timeout', 'ban', 'unban'].includes(body.action)) throw new KickError('Unknown Kick action.');
        if (body.action === 'timeout' && (!Number.isInteger(body.minutes) || body.minutes < 1 || body.minutes > 10080))
          throw new KickError('Choose 1 to 10080 minutes.');
        await call(owner, body.action === 'unban' ? 'DELETE' : 'POST', '/moderation/bans', {
          broadcaster_user_id: owner.userId, user_id: userId,
          ...(body.action === 'timeout' ? { duration: body.minutes } : {}),
        });
      }
      return { confirmed: true };
    });
  }
  return { request, callback };
}
export const kick = kickAccount();
