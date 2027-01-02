// YouTube sign-in through Google, for things that need the official API:
// changing the stream title, and running polls.
//
// THE OPEN-SOURCE CATCH (see docs/google-project.md):
// Google treats a desktop app's "client secret" as not really secret, so anyone
// who has it can make requests that use up the app's ONE shared YouTube quota for
// every user. So the project's Google client ID and secret are NEVER in this repo.
// They are read from, in order:
//   1. ZZB_GOOGLE_CLIENT_ID and ZZB_GOOGLE_CLIENT_SECRET environment variables
//   2. google-client.json in the app-data folder (outside the repo)
// Official release builds get them added at build time from a private CI secret.
// Forks and people running from source make their own Google project instead.
//
// Sign-in uses Google's flow for installed apps: your browser opens Google's page,
// Google sends you back to a one-time address on this computer (127.0.0.1), and
// PKCE makes sure only this app can finish the sign-in.
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { deleteSecret, loadSecret, saveSecret } from './secrets.ts';
import { dataDir } from './settings.ts';
import type { Emit } from './types.ts';

const AUTH_URL = process.env.ZZB_GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = process.env.ZZB_GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const REVOKE_URL = process.env.ZZB_GOOGLE_REVOKE_URL || 'https://oauth2.googleapis.com/revoke';
export const YT_API = process.env.ZZB_YOUTUBE_API_BASE || 'https://youtube.googleapis.com/youtube/v3';

// Lets the app change your stream's title and run polls in your live chat.
export const SCOPES = ['https://www.googleapis.com/auth/youtube.force-ssl'];
const ACCOUNT = 'youtube';
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;

interface ClientConfig {
  clientId: string;
  clientSecret: string;
}

interface StoredToken {
  refreshToken: string;
  channelId: string;
  channelTitle: string;
}

export interface YouTubeAuthState {
  type: 'youtube-auth';
  platform: 'youtube';
  /** 'unavailable' = this copy of the app has no Google project set up. */
  status: 'unavailable' | 'signed-out' | 'pending' | 'signed-in';
  channel?: string;
  signInUrl?: string;
  error?: string;
}

export class YouTubeApiError extends Error {
  status: number;
  reason: string;
  constructor(status: number, message: string, reason = '') {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}

let client: ClientConfig | null = null;
let token: StoredToken | null = null;
let access: { value: string; expires: number } | null = null;
let state: YouTubeAuthState = { type: 'youtube-auth', platform: 'youtube', status: 'unavailable' };
let emit: Emit = () => {};
let pending: { server: Server; timer: NodeJS.Timeout } | null = null;

function setState(next: Omit<YouTubeAuthState, 'type' | 'platform'>) {
  state = { type: 'youtube-auth', platform: 'youtube', ...next };
  emit(state as any);
}

export const youtubeAuthState = () => state;
export const signedInYouTubeId = () => state.status === 'signed-in' ? token?.channelId : undefined;
export const youtubeSignedIn = () => !!token;

async function loadClient(): Promise<ClientConfig | null> {
  const id = process.env.ZZB_GOOGLE_CLIENT_ID;
  const secret = process.env.ZZB_GOOGLE_CLIENT_SECRET;
  if (id && secret) return { clientId: id, clientSecret: secret };
  try {
    const raw = JSON.parse(await readFile(join(dataDir(), 'google-client.json'), 'utf8'));
    // Accept both our own shape and the file Google Cloud lets you download.
    const c = raw.installed ?? raw;
    const clientId = c.client_id ?? c.clientId;
    const clientSecret = c.client_secret ?? c.clientSecret;
    return clientId && clientSecret ? { clientId, clientSecret } : null;
  } catch {
    return null;
  }
}

async function tokenRequest(body: Record<string, string>): Promise<any> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: client!.clientId, client_secret: client!.clientSecret, ...body }),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new YouTubeApiError(res.status, data.error_description || data.error || `Google answered ${res.status}`, data.error);
  return data;
}

async function accessToken(): Promise<string> {
  if (!token) throw new YouTubeApiError(401, 'Connect your YouTube account first.');
  if (access && access.expires > Date.now() + 60_000) return access.value;
  try {
    const data = await tokenRequest({ grant_type: 'refresh_token', refresh_token: token.refreshToken });
    access = { value: data.access_token, expires: Date.now() + Number(data.expires_in ?? 3600) * 1000 };
    return access.value;
  } catch (err) {
    if ((err as YouTubeApiError).reason === 'invalid_grant') {
      // Revoked, or 7 days passed while the Google app is still in testing mode.
      await clearSignIn();
      setState({ status: 'signed-out', error: 'YouTube sign-in expired. Connect again.' });
    }
    throw err;
  }
}

/** Calls the YouTube API as the signed-in channel. */
export async function youtube(method: string, path: string, body?: unknown, current?: () => boolean): Promise<any> {
  const call = async () => {
    const bearer = await accessToken();
    if (current && !current()) throw new Error('Channel changed. Reopen Stream.');
    return fetch(`${YT_API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${bearer}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  };
  let res = await call();
  if (res.status === 401) {
    access = null;
    res = await call();
  }
  const data: any = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (!res.ok) {
    const reason = data?.error?.errors?.[0]?.reason ?? '';
    throw new YouTubeApiError(res.status, data?.error?.message || `YouTube answered ${res.status}`, reason);
  }
  return data;
}

async function clearSignIn() {
  token = null;
  access = null;
  await deleteSecret(ACCOUNT);
}

export async function initYouTubeAuth(emitter: Emit): Promise<void> {
  emit = emitter;
  client = await loadClient();
  if (!client) return setState({ status: 'unavailable' });
  const raw = await loadSecret(ACCOUNT);
  if (!raw) return setState({ status: 'signed-out' });
  try {
    token = JSON.parse(raw);
    await accessToken();
    setState({ status: 'signed-in', channel: token!.channelTitle });
  } catch {
    if (state.status !== 'signed-out') setState({ status: token ? 'signed-in' : 'signed-out', channel: token?.channelTitle });
  }
}

const b64url = (buf: Buffer) => buf.toString('base64url');

function openBrowser(link: string) {
  const [cmd, args] =
    process.platform === 'win32'
      ? ['rundll32', ['url.dll,FileProtocolHandler', link]]
      : process.platform === 'darwin'
        ? ['open', [link]]
        : ['xdg-open', [link]];
  try {
    spawn(cmd as string, args as string[], { stdio: 'ignore', detached: true }).unref();
  } catch {
    /* the link is also shown in the app */
  }
}

function stopPending() {
  if (!pending) return;
  clearTimeout(pending.timer);
  pending.server.close();
  pending = null;
}

const PAGE = (msg: string) =>
  `<!doctype html><meta charset="utf-8"><title>zerozero.bot</title>` +
  `<body style="font:16px system-ui;background:#0f1014;color:#e8e9ee;display:grid;place-items:center;height:90vh">` +
  `<p>${msg}</p></body>`;

/** Starts sign-in: opens Google in the browser; finishes in the background. */
export async function startYouTubeLogin(): Promise<YouTubeAuthState> {
  if (!client) client = await loadClient();
  if (!client) {
    setState({ status: 'unavailable' });
    return state;
  }
  stopPending();
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const nonce = b64url(randomBytes(16));

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== '/') return void res.writeHead(404).end();
    const fail = (msg: string) => {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' }).end(PAGE(msg));
      stopPending();
      setState({ status: token ? 'signed-in' : 'signed-out', channel: token?.channelTitle, error: msg });
    };
    if (url.searchParams.get('state') !== nonce) return fail('This sign-in link is not from zerozero.bot. Try again from the app.');
    if (url.searchParams.get('error')) return fail('YouTube sign-in was cancelled.');
    const code = url.searchParams.get('code');
    if (!code) return fail('Google did not send a sign-in code.');
    try {
      const port = (server.address() as { port: number }).port;
      const data = await tokenRequest({
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
        redirect_uri: `http://127.0.0.1:${port}`,
      });
      if (!data.refresh_token) throw new Error('Google did not give a lasting sign-in. Try again.');
      access = { value: data.access_token, expires: Date.now() + Number(data.expires_in ?? 3600) * 1000 };
      token = { refreshToken: data.refresh_token, channelId: '', channelTitle: '' };
      const ch = await youtube('GET', '/channels?part=snippet&mine=true');
      const mine = ch.items?.[0];
      if (!mine) throw new Error('That Google account has no YouTube channel.');
      token = { refreshToken: data.refresh_token, channelId: mine.id, channelTitle: mine.snippet?.title ?? 'YouTube' };
      await saveSecret(ACCOUNT, JSON.stringify(token));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(PAGE('YouTube is connected. You can close this tab and go back to zerozero.bot.'));
      stopPending();
      setState({ status: 'signed-in', channel: token.channelTitle });
    } catch (err) {
      token = null;
      access = null;
      fail((err as Error).message);
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const link =
    `${AUTH_URL}?` +
    new URLSearchParams({
      client_id: client.clientId,
      redirect_uri: `http://127.0.0.1:${port}`,
      response_type: 'code',
      scope: SCOPES.join(' '),
      code_challenge: challenge,
      code_challenge_method: 'S256',
      access_type: 'offline',
      prompt: 'consent',
      state: nonce,
    });
  const timer = setTimeout(() => {
    stopPending();
    setState({ status: token ? 'signed-in' : 'signed-out', channel: token?.channelTitle, error: 'Sign-in timed out. Try again.' });
  }, SIGN_IN_TIMEOUT_MS);
  pending = { server, timer };
  setState({ status: 'pending', signInUrl: link });
  if (!process.env.ZZB_NO_BROWSER) openBrowser(link);
  return state;
}

export function cancelYouTubeLogin() {
  stopPending();
  if (state.status === 'pending') setState({ status: token ? 'signed-in' : 'signed-out', channel: token?.channelTitle });
}

export async function signOutYouTube(): Promise<void> {
  stopPending();
  if (token) {
    await fetch(`${REVOKE_URL}?token=${encodeURIComponent(token.refreshToken)}`, { method: 'POST' }).catch(() => {});
  }
  await clearSignIn();
  setState({ status: client ? 'signed-out' : 'unavailable' });
}
