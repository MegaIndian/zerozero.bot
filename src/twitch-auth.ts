// Twitch sign-in with the Device Code flow: the app shows a short code, you approve
// it on twitch.tv/activate, and no client secret is ever needed (the app is
// registered on Twitch as a "Public" client). Refresh tokens can be used once,
// so every refresh saves the new pair right away.
import { deleteSecret, loadSecret, saveSecret } from './secrets.ts';
import type { Emit } from './types.ts';

// Public identifier of the zerozero.bot Twitch app (registered as "Open Stream Bot"). Not a secret.
// Forks can use their own: set OSB_TWITCH_CLIENT_ID.
export const CLIENT_ID = process.env.OSB_TWITCH_CLIENT_ID || 'piw5gfmmibq4jrqgatmyu9vpjyvslm';
const ID_BASE = process.env.OSB_TWITCH_ID_BASE || 'https://id.twitch.tv';
export const HELIX_BASE = process.env.OSB_TWITCH_HELIX_BASE || 'https://api.twitch.tv/helix';

export const SCOPES = ['channel:manage:predictions'];
const ACCOUNT = 'twitch';

interface StoredToken {
  accessToken: string;
  refreshToken: string;
  login: string;
  userId: string;
  scopes: string[];
}

export interface AuthState {
  type: 'auth';
  platform: 'twitch';
  status: 'signed-out' | 'pending' | 'signed-in';
  login?: string;
  userCode?: string;
  verificationUri?: string;
  error?: string;
}

let token: StoredToken | null = null;
let state: AuthState = { type: 'auth', platform: 'twitch', status: 'signed-out' };
let emit: Emit = () => {};
let pendingTimer: NodeJS.Timeout | undefined;
let refreshing: Promise<boolean> | null = null;
const listeners = new Set<() => void>();

function setState(next: Omit<AuthState, 'type' | 'platform'>) {
  state = { type: 'auth', platform: 'twitch', ...next };
  emit(state);
  for (const l of listeners) l();
}

export const authState = () => state;
export const signedInUser = () => (token ? { login: token.login, userId: token.userId } : null);
export const onAuthChange = (fn: () => void) => listeners.add(fn);

async function form(path: string, body: Record<string, string>): Promise<{ status: number; data: any }> {
  const res = await fetch(`${ID_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function validate(accessToken: string): Promise<{ login: string; user_id: string; scopes: string[] } | null> {
  const res = await fetch(`${ID_BASE}/oauth2/validate`, { headers: { Authorization: `OAuth ${accessToken}` } });
  if (!res.ok) return null;
  return res.json() as Promise<any>;
}

async function store(accessToken: string, refreshToken: string): Promise<boolean> {
  const info = await validate(accessToken);
  if (!info) return false;
  token = { accessToken, refreshToken, login: info.login, userId: info.user_id, scopes: info.scopes ?? [] };
  await saveSecret(ACCOUNT, JSON.stringify(token));
  return true;
}

/** Swaps the refresh token for a new pair. Returns false if the sign-in is gone. */
async function refresh(): Promise<boolean> {
  if (!token) return false;
  refreshing ??= (async () => {
    const { status, data } = await form('/oauth2/token', {
      grant_type: 'refresh_token',
      refresh_token: token!.refreshToken,
      client_id: CLIENT_ID,
    });
    if (status === 200 && data.access_token && (await store(data.access_token, data.refresh_token))) return true;
    await signOut(false);
    setState({ status: 'signed-out', error: 'Twitch sign-in expired. Connect again.' });
    return false;
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

export async function initAuth(emitter: Emit): Promise<void> {
  emit = emitter;
  const raw = await loadSecret(ACCOUNT);
  if (!raw) return setState({ status: 'signed-out' });
  try {
    token = JSON.parse(raw);
  } catch {
    return setState({ status: 'signed-out' });
  }
  const ok = (await validate(token!.accessToken)) || (await refresh());
  if (token && ok) setState({ status: 'signed-in', login: token.login });
}

/** Starts sign-in: returns the code to show; finishes in the background. */
export async function startLogin(): Promise<AuthState> {
  clearTimeout(pendingTimer);
  const { status, data } = await form('/oauth2/device', { client_id: CLIENT_ID, scopes: SCOPES.join(' ') });
  if (status !== 200) {
    setState({ status: 'signed-out', error: data.message || `Twitch answered ${status}` });
    return state;
  }
  const deadline = Date.now() + Number(data.expires_in ?? 1800) * 1000;
  let interval = Math.max(Number(data.interval) || 5, 1) * 1000;
  setState({ status: 'pending', userCode: data.user_code, verificationUri: data.verification_uri });

  const poll = async () => {
    if (state.status !== 'pending') return;
    if (Date.now() > deadline) return setState({ status: 'signed-out', error: 'The code expired. Try again.' });
    const r = await form('/oauth2/token', {
      client_id: CLIENT_ID,
      scopes: SCOPES.join(' '),
      device_code: data.device_code,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    }).catch(() => ({ status: 0, data: {} as any }));
    if (r.status === 200 && r.data.access_token) {
      if (await store(r.data.access_token, r.data.refresh_token)) {
        return setState({ status: 'signed-in', login: token!.login });
      }
      return setState({ status: 'signed-out', error: 'Twitch did not accept the sign-in.' });
    }
    const msg = String(r.data.message ?? '');
    if (msg === 'slow_down') interval += 5000;
    else if (msg && msg !== 'authorization_pending') {
      return setState({ status: 'signed-out', error: msg === 'access_denied' ? 'Sign-in was declined.' : msg });
    }
    pendingTimer = setTimeout(poll, interval);
  };
  pendingTimer = setTimeout(poll, interval);
  return state;
}

export function cancelLogin() {
  clearTimeout(pendingTimer);
  if (state.status === 'pending') setState({ status: token ? 'signed-in' : 'signed-out', login: token?.login });
}

export async function signOut(announce = true): Promise<void> {
  clearTimeout(pendingTimer);
  if (token) {
    await form('/oauth2/revoke', { client_id: CLIENT_ID, token: token.accessToken }).catch(() => {});
  }
  token = null;
  await deleteSecret(ACCOUNT);
  if (announce) setState({ status: 'signed-out' });
}

export class TwitchApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Calls the Twitch API as the signed-in user, refreshing the sign-in once if needed. */
export async function helix(method: string, path: string, body?: unknown): Promise<any> {
  if (!token) throw new TwitchApiError(401, 'Connect your Twitch account first.');
  const call = () =>
    fetch(`${HELIX_BASE}${path}`, {
      method,
      headers: {
        'Client-Id': CLIENT_ID,
        Authorization: `Bearer ${token!.accessToken}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  let res = await call();
  if (res.status === 401 && (await refresh())) res = await call();
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new TwitchApiError(res.status, data.message || `Twitch answered ${res.status}`);
  return data;
}
