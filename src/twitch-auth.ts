// Twitch sign-in with the Device Code flow: the app shows a short code, you approve
// it on twitch.tv/activate, and no client secret is ever needed (the app is
// registered on Twitch as a "Public" client). Refresh tokens can be used once,
// so every refresh saves the new pair right away.
//
// Two sign-ins can be kept:
//   main - your own channel account: predictions, viewer counts, and chat replies
//          when no bot account is connected.
//   bot  - optional second account (e.g. "MyChannelBot") that posts the chat-command
//          replies, so they don't come from your own name.
import { deleteSecret, loadSecret, saveSecret } from './secrets.ts';
import type { Emit } from './types.ts';

// Public identifier of the "zerozero.bot" Twitch app. Not a secret.
// Forks can use their own: set ZZB_TWITCH_CLIENT_ID.
export const CLIENT_ID = process.env.ZZB_TWITCH_CLIENT_ID || 'piw5gfmmibq4jrqgatmyu9vpjyvslm';
const ID_BASE = process.env.ZZB_TWITCH_ID_BASE || 'https://id.twitch.tv';
export const HELIX_BASE = process.env.ZZB_TWITCH_HELIX_BASE || 'https://api.twitch.tv/helix';

// user:write:chat lets chat commands post replies; channel:manage:broadcast and
// channel:manage:polls let the Stream window change the title and category and run polls;
// the two moderator: permissions let the chat screen time out, ban and delete messages.
// moderator:read:followers and channel:moderate let Activity show follows and who banned whom, and why.
// channel:read:redemptions lets the TTS window list your channel point rewards.
export const SCOPES = [
  'channel:manage:predictions',
  'user:write:chat',
  'channel:manage:broadcast',
  'channel:manage:polls',
  'moderator:manage:banned_users',
  'moderator:manage:chat_messages',
  'moderator:read:followers',
  'channel:moderate',
  'channel:read:redemptions',
];
export const BOT_SCOPES = ['user:write:chat'];

export type Role = 'main' | 'bot';

interface StoredToken {
  accessToken: string;
  refreshToken: string;
  login: string;
  userId: string;
  scopes: string[];
}

export interface AuthState {
  /** 'auth' for the main account, 'bot-auth' for the bot account. */
  type: 'auth' | 'bot-auth';
  platform: 'twitch';
  status: 'signed-out' | 'pending' | 'signed-in';
  login?: string;
  userCode?: string;
  verificationUri?: string;
  error?: string;
}

export class TwitchApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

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

class TwitchAccount {
  private token: StoredToken | null = null;
  private state: AuthState;
  private emit: Emit = () => {};
  private pendingTimer: NodeJS.Timeout | undefined;
  // Sign-out invalidates in-flight requests and queues deletion behind any keyring prompt.
  private generation = 0;
  private storage = Promise.resolve();
  private refreshing: Promise<boolean> | null = null;
  private listeners = new Set<() => void>();
  /** Checked before a new sign-in is kept (the bot uses it to refuse your main account). */
  accept: (login: string) => string | null = () => null;

  private readonly account: string;
  private readonly eventType: AuthState['type'];
  private readonly scopes: string[];

  constructor(account: string, eventType: AuthState['type'], scopes: string[]) {
    this.account = account;
    this.eventType = eventType;
    this.scopes = scopes;
    this.state = { type: eventType, platform: 'twitch', status: 'signed-out' };
  }

  private setState(next: Omit<AuthState, 'type' | 'platform'>) {
    this.state = { type: this.eventType, platform: 'twitch', ...next };
    this.emit(this.state);
    for (const l of this.listeners) l();
  }

  authState = () => this.state;
  signedInUser = () => (this.token ? { login: this.token.login, userId: this.token.userId } : null);
  onAuthChange = (fn: () => void) => this.listeners.add(fn);
  /** True when the saved sign-in includes this permission (older sign-ins may not). */
  hasScope = (scope: string) => !!this.token?.scopes.includes(scope);

  private async store(accessToken: string, refreshToken: string, generation: number, rotating = false): Promise<boolean> {
    const info = await validate(accessToken);
    if (!info || generation !== this.generation) return false;
    const next = { accessToken, refreshToken, login: info.login, userId: info.user_id, scopes: info.scopes ?? [] };
    try {
      const write = this.storage.then(() => saveSecret(this.account, JSON.stringify(next)));
      this.storage = write.catch(() => {});
      await write;
      if (generation !== this.generation) return false;
    } catch {
      if (generation !== this.generation) return false;
      // A refreshed pair replaces single-use credentials. Keep it for this session.
      if (!rotating) throw new Error('Could not save the Twitch sign-in.');
      this.token = next;
      this.setState({ status: 'signed-in', login: next.login, error: 'Twitch is connected for this session only. Unlock your password store and reconnect.' });
      return true;
    }
    this.token = next;
    return true;
  }

  /** Swaps the refresh token for a new pair. Returns false if the sign-in is gone. */
  private refresh(): Promise<boolean> {
    if (!this.token) return Promise.resolve(false);
    const generation = this.generation;
    this.refreshing ??= (async () => {
      const { status, data } = await form('/oauth2/token', {
        grant_type: 'refresh_token',
        refresh_token: this.token!.refreshToken,
        client_id: CLIENT_ID,
      });
      if (status === 200 && data.access_token && (await this.store(data.access_token, data.refresh_token, generation, true))) return true;
      if (generation !== this.generation) return false;
      await this.signOut(false);
      this.setState({ status: 'signed-out', error: 'Twitch sign-in expired. Connect again.' });
      return false;
    })().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  init = async (emitter: Emit): Promise<void> => {
    this.emit = emitter;
    const generation = this.generation;
    const raw = await loadSecret(this.account);
    if (generation !== this.generation) return;
    if (!raw) return this.setState({ status: 'signed-out' });
    try {
      this.token = JSON.parse(raw);
    } catch {
      return this.setState({ status: 'signed-out' });
    }
    const ok = (await validate(this.token!.accessToken)) || (await this.refresh());
    if (this.token && ok && this.state.status !== 'signed-in') this.setState({ status: 'signed-in', login: this.token.login });
  };

  /** Starts sign-in: returns the code to show; finishes in the background. */
  startLogin = async (extraScopes: readonly string[] = []): Promise<AuthState> => {
    clearTimeout(this.pendingTimer);
    const generation = this.generation;
    const scopes = [...new Set([...this.scopes, ...(this.token?.scopes ?? []), ...extraScopes])].join(' ');
    const { status, data } = await form('/oauth2/device', { client_id: CLIENT_ID, scopes });
    if (generation !== this.generation) return this.state;
    if (status !== 200) {
      this.setState({ status: this.token ? 'signed-in' : 'signed-out', login: this.token?.login, error: 'Could not start Twitch sign-in. Try again.' });
      return this.state;
    }
    const deadline = Date.now() + Number(data.expires_in ?? 1800) * 1000;
    let interval = Math.max(Number(data.interval) || 5, 1) * 1000;
    this.setState({ status: 'pending' });

    const back = (error: string) =>
      this.setState({ status: this.token ? 'signed-in' : 'signed-out', login: this.token?.login, error });

    const schedule = () => {
      this.pendingTimer = setTimeout(() => {
        void poll().catch(() => {
          if (generation !== this.generation || this.state.status !== 'pending') return;
          back(process.platform === 'linux'
            ? 'Could not finish Twitch sign-in. Check your connection, install secret-tool and unlock your keyring, then try again.'
            : 'Could not finish Twitch sign-in. Check your connection and password store, then try again.');
        });
      }, interval);
    };
    const poll = async () => {
      if (generation !== this.generation || this.state.status !== 'pending') return;
      if (Date.now() > deadline) return back('The code expired. Try again.');
      const r = await form('/oauth2/token', {
        client_id: CLIENT_ID,
        scopes,
        device_code: data.device_code,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }).catch(() => ({ status: 0, data: {} as any }));
      if (generation !== this.generation || this.state.status !== 'pending') return;
      if (r.status === 200 && r.data.access_token) {
        const info = await validate(r.data.access_token);
        if (generation !== this.generation || this.state.status !== 'pending') return;
        const refusal = info ? this.accept(info.login) ||
          ((this.token?.scopes ?? []).some(scope => !info.scopes?.includes(scope))
            ? 'Twitch did not return your previous permissions. Your existing connection was kept.' : null) : 'Twitch did not accept the sign-in.';
        if (refusal) {
          await form('/oauth2/revoke', { client_id: CLIENT_ID, token: r.data.access_token }).catch(() => {});
          return back(refusal);
        }
        const saved = await this.store(r.data.access_token, r.data.refresh_token, generation);
        if (generation !== this.generation) return;
        if (saved) {
          return this.setState({ status: 'signed-in', login: this.token!.login });
        }
        return back('Twitch did not accept the sign-in.');
      }
      const msg = String(r.data.message ?? '');
      if (msg === 'slow_down') interval += 5000;
      else if (msg && msg !== 'authorization_pending') {
        return back(msg === 'access_denied' ? 'Sign-in was declined.' : 'The code expired or could not be approved. Try again.');
      }
      schedule();
    };
    schedule();
    // Only the initiating request receives the activation code. Events and replay stay public.
    return { ...this.state, userCode: data.user_code, verificationUri: 'https://www.twitch.tv/activate' };
  };

  cancelLogin = () => {
    clearTimeout(this.pendingTimer);
    if (this.state.status === 'pending') {
      this.setState({ status: this.token ? 'signed-in' : 'signed-out', login: this.token?.login });
    }
  };

  signOut = async (announce = true): Promise<void> => {
    clearTimeout(this.pendingTimer);
    const generation = ++this.generation;
    const previous = this.token;
    this.token = null;
    this.refreshing = null;
    this.storage = this.storage.then(() => deleteSecret(this.account));
    await Promise.all([
      this.storage,
      previous && form('/oauth2/revoke', { client_id: CLIENT_ID, token: previous.accessToken }).catch(() => {}),
    ]);
    if (announce && generation === this.generation && !this.token) this.setState({ status: 'signed-out' });
  };

  /** Calls the Twitch API as this account, refreshing the sign-in once if needed. */
  helix = async (method: string, path: string, body?: unknown): Promise<any> => {
    if (!this.token) throw new TwitchApiError(401, 'Connect your Twitch account first.');
    const call = () =>
      fetch(`${HELIX_BASE}${path}`, {
        method,
        headers: {
          'Client-Id': CLIENT_ID,
          Authorization: `Bearer ${this.token!.accessToken}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    let res = await call();
    if (res.status === 401 && (await this.refresh())) res = await call();
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new TwitchApiError(res.status, data.message || `Twitch answered ${res.status}`);
    return data;
  };
}

const main = new TwitchAccount('twitch', 'auth', SCOPES);
export const bot = new TwitchAccount('twitch-bot', 'bot-auth', BOT_SCOPES);
bot.accept = (login) =>
  login === main.signedInUser()?.login
    ? `That's your main account. Sign in as the bot account instead (use a private window on twitch.tv/activate).`
    : null;

// The main account, used everywhere that existed before the bot account.
export const authState = main.authState;
export const signedInUser = main.signedInUser;
export const onAuthChange = main.onAuthChange;
export const hasScope = main.hasScope;
export const initAuth = main.init;
export const startLogin = (extra: readonly string[] = []) => main.startLogin(extra);
// Private messages and review permissions are requested only from the explicit
// Twitch desk connection, never during ordinary login or bot authorization.
export const DESK_SCOPES = {
  modes: 'moderator:manage:chat_settings',
  review: 'moderator:manage:automod',
  whispers: 'user:read:whispers',
  chatters: 'moderator:read:chatters',
  clips: 'clips:edit',
};
export const MANAGE_REWARDS = 'channel:manage:redemptions';
export const startPointsLogin = () => main.startLogin([
  MANAGE_REWARDS, ...Object.values(DESK_SCOPES).filter(hasScope),
]);
export const startDeskLogin = (whispers: boolean, clips: boolean, _reserved = false, chatters = false) => main.startLogin([
  ...(hasScope(MANAGE_REWARDS) ? [MANAGE_REWARDS] : []),
  DESK_SCOPES.modes, DESK_SCOPES.review, ...(whispers ? [DESK_SCOPES.whispers] : []),
  ...(clips ? [DESK_SCOPES.clips] : []),
  ...(chatters ? [DESK_SCOPES.chatters] : []),
]);
export const cancelLogin = main.cancelLogin;
export const signOut = main.signOut;
export const helix = main.helix;

main.accept = login => login === bot.signedInUser()?.login ? 'Use the broadcaster account, not the separate bot.' :
  signedInUser() && login !== signedInUser().login ? 'Reconnect with the same broadcaster account. Disconnect first to switch accounts.' : null;
