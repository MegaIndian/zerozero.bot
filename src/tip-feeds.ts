// Outbound-only listeners. Never forward payment records, emails, addresses,
// payment identifiers or raw provider payloads to the bot's feeds.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { profileDir } from './profiles.ts';
import { deleteSecret, loadProtectedSecret as loadSecret, saveSecret } from './secrets.ts';

const providers = ['streamelements', 'streamlabs'] as const;
type Provider = typeof providers[number];
type TipEvent = { type: 'external'; value: string; user: string; message: string; amount: number; currency: string };
type Entry = { id: string; event: TipEvent };
type Status = { saved: boolean; detail: string; count: number };
type Slot = Status & { stop?: () => void; busy?: boolean };
const newSlot = (): Slot => ({ saved: false, detail: 'Off', count: 0 });
const clean = (s: unknown, n: number) => typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n) : '';
const topics = ['channel.tips', 'channel.activities'];

function entry(provider: Provider, kind: 'tip' | 'merch', id: unknown, name: unknown, text?: unknown,
  amount?: unknown, currency?: unknown): Entry | null {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_.:-]{1,150}$/.test(id)) return null;
  const value = provider + '.' + kind;
  const user = clean(name, 50) || 'Anonymous';
  if (kind === 'merch') return { id: value + ':' + id, event: { type: 'external', value, user, message: 'Merch order', amount: 0, currency: '' } };
  if (typeof amount !== 'number' && !(typeof amount === 'string' && /^\d+(\.\d+)?$/.test(amount))) return null;
  if (!Number.isFinite(+amount) || +amount <= 0 || typeof currency !== 'string' || !/^[a-z]{3}$/i.test(currency)) return null;
  return { id: value + ':' + id, event: { type: 'external', value, user, message: clean(text, 500), amount: +amount, currency: currency.toUpperCase() } };
}

function elements(packet: any) {
  const { data, topic } = packet;
  if (!data || data.isTest || data.test || (packet.room && data.channel !== packet.room)) return null;
  if (topic === 'channel.activities' && data.type === 'merch')
    return entry('streamelements', 'merch', data._id || data.activityId || packet.id, data.data?.username);
  if (topic !== 'channel.tips' || data.status !== 'success' || data.approved !== 'allowed') return null;
  const tip = data.donation;
  return entry('streamelements', 'tip', data._id, tip?.user?.username, tip?.message, tip?.amount, tip?.currency);
}

function labs(packet: any, send: (item: Entry | null) => void) {
  if (packet?.[0] !== 'event') return;
  const data = packet[1];
  if (data?.type !== 'donation' || data.for || data.isTest || data.test || !Array.isArray(data.message)) return;
  for (const tip of data.message.slice(0,100)) {
    if (!tip || tip.isTest || tip.test) continue;
    send(entry('streamlabs', 'tip', tip._id || (tip.id ? String(tip.id) : data.event_id), tip.name, tip.message, tip.amount, tip.currency));
  }
}

// A non-secret local key keeps deleted and newly recreated profiles with the
// same name from inheriting each other's accounts. Never copy it with settings.
function ownerKey(profile: string, create: boolean) {
  const folder = profileDir(profile);
  const path = join(folder, 'tip-feed-owner.txt');
  try {
    const key = readFileSync(path, 'utf8');
    if (/^[0-9a-f-]{36}$/.test(key)) return key;
    throw new Error('Invalid local feed ID.');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    if (!create) return '';
    mkdirSync(folder, { recursive: true });
    const key = randomUUID();
    writeFileSync(path, key, { flag: 'wx' });
    return key;
  }
}

const services = { loadSecret, saveSecret, deleteSecret, ownerKey, socket: (url: string) => new WebSocket(url) };
export function createTipFeeds(emit: (event: TipEvent, profile: string) => void, api = services) {
  function create(profile: string) {
    const slots = { streamelements: newSlot(), streamlabs: newSlot() };
    const seen = new Set<string>();
    let forward = false;
    let stopped = false;
    function send(item: Entry | null) {
      if (!item || stopped || seen.has(item.id)) return false;
      seen.add(item.id);
      if (seen.size > 1000) seen.delete(seen.values().next().value!);
      const source = item.event.value.startsWith('streamlabs.') ? 'streamlabs' : 'streamelements';
      slots[source].count++;
      emit(item.event, profile);
      return true;
    }
    function listen(provider: Provider, token: string) {
      const slot = slots[provider];
      slot.stop?.();
      slot.saved = true;
      let retry = 2000, closed = false, retryTimer: NodeJS.Timeout | undefined;
      let end = () => {};
      slot.stop = () => { closed = true; clearTimeout(retryTimer); end(); slot.stop = undefined; };
      function connect() {
        if (closed) return;
        const astro = provider === 'streamelements';
        slot.detail = 'Connecting';
        let socket: WebSocket;
        let timer: NodeJS.Timeout | undefined, ping: NodeJS.Timeout | undefined;
        let done = false;
        const rooms = new Map<string,string>();
        function finish(reconnect: boolean) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          clearInterval(ping);
          socket?.close();
          if (closed) return;
          slot.detail = reconnect ? 'Disconnected · retrying' : 'Connection refused · check token and permissions';
          if (reconnect) {
            retryTimer = setTimeout(connect, retry);
            retry = Math.min(retry * 2, 120000);
          }
        }
        end = () => finish(false);
        const timeout = (ms: number) => {
          clearTimeout(timer);
          timer = setTimeout(() => finish(true), ms);
        };
        try {
          socket = api.socket(astro ? 'wss://astro.streamelements.com/' :
            'wss://sockets.streamlabs.com/socket.io/?EIO=3&transport=websocket&token=' + encodeURIComponent(token));
        } catch { finish(true); return; }
        timeout(15000);
        socket.addEventListener('close', () => finish(true));
        socket.addEventListener('error', () => finish(true));
        let ready = false, pongTimeout = 0;
        const responses = new Set<string>();
        socket.addEventListener('message', ({ data }) => {
          if (done || closed || stopped || typeof data !== 'string' || data.length > 256000) return;
          try {
            if (astro) {
              const msg = JSON.parse(data);
              if (msg.type === 'welcome' && !ready) {
                ready = true;
                for (const topic of topics) socket.send(JSON.stringify({ type: 'subscribe', nonce: topic,
                  data: { topic, token_type: 'jwt', token } }));
              } else if (msg.type === 'response' && topics.includes(msg.nonce)) {
                responses.add(msg.nonce);
                if (!msg.error && msg.data?.topic === msg.nonce && msg.data.room) rooms.set(msg.nonce, msg.data.room);
                if (responses.size === topics.length) {
                  clearTimeout(timer);
                  if (!rooms.size) return finish(false);
                  retry = 2000;
                  slot.detail = rooms.size === 2 ? 'Tips and merch connected' :
                    rooms.has('channel.tips') ? 'Tips only · missing merch permission' : 'Merch only · missing tip permission';
                }
              } else if (msg.type === 'reconnect') finish(true);
              else if (msg.type === 'message' && rooms.has(msg.topic) && rooms.get(msg.topic) === msg.data?.channel) send(elements(msg));
            } else {
              // Streamlabs documents Socket.IO 2 over WebSocket. Engine.IO 3
              // sends an opening packet, then the client sends periodic pings.
              if (data.startsWith('0') && !ping) {
                const hello = JSON.parse(data.slice(1));
                const interval = Number(hello.pingInterval);
                if (!Number.isFinite(interval) || interval < 1000 || interval > 120000) return finish(true);
                pongTimeout = interval + Math.min(Math.max(Number(hello.pingTimeout) || 10000, 1000), 120000);
                ping = setInterval(() => { if (!done && socket.readyState === 1) socket.send('2'); }, interval);
              } else if (data === '40' && ping) {
                ready = true;
                retry = 2000;
                slot.detail = 'Tips connected';
                timeout(pongTimeout);
              } else if (data === '3' && ready) timeout(pongTimeout);
              else if (data.startsWith('44')) finish(false);
              else if (data === '41' || data === '1') finish(true);
              else if (ready && data.startsWith('42')) labs(JSON.parse(data.slice(2)), send);
            }
          } catch { /* Ignore malformed frames. No raw packets or tokens in logs. */ }
        });
      }
      connect();
    }
    function status() {
      const state = ({ saved, count, detail }: Slot) => ({ saved, count, detail });
      return { profile, forward, streamelements: state(slots.streamelements), streamlabs: state(slots.streamlabs) };
    }
    function storage(provider: Provider, create: boolean) {
      const key = api.ownerKey(profile, create);
      return key ? 'tips-' + provider + '-' + key : '';
    }
    async function update(provider: Provider, action: 'restore' | 'connect' | 'forget', token = '') {
      const slot = slots[provider];
      if (slot.busy) throw new Error('Wait for the current feed change.');
      if (action === 'connect' && !/^[!-~]{8,8192}$/.test(token)) throw new Error('Enter the provider token.');
      slot.busy = true;
      try {
        const key = storage(provider, action === 'connect');
        if (!key) return;
        if (action === 'forget') {
          slot.stop?.();
          slot.detail = 'Stopped';
          await api.deleteSecret(key);
          if (await api.loadSecret(key)) throw new Error();
          slot.saved = false;
        } else {
          if (action === 'connect') await api.saveSecret(key, token);
          else token = await api.loadSecret(key) || '';
          if (token && !stopped) listen(provider, token);
        }
      } catch {
        slot.detail = 'Check protected storage';
        throw new Error('Could not access protected storage.');
      } finally { slot.busy = false; }
    }
    async function request(body: any) {
      if (stopped || body?.profile !== profile) throw new Error('Profile changed. Reopen Channels.');
      if (body.action === 'bridge' && typeof body.on === 'boolean') forward = body.on;
      else if (body.action === 'forward' && forward) {
        if (body.provider !== 'streamlabs' || body.kind !== 'merch' || typeof body.user !== 'string' || !body.user.trim() || body.user.length > 50)
          throw new Error('Use a public display name for the Streamlabs merch event.');
        const item = entry('streamlabs', 'merch', body.id, body.user);
        if (!item) throw new Error('Choose a unique order event ID.');
        return { accepted: send(item) };
      } else if (body.action !== 'status') {
        if (!providers.includes(body.provider) || !['connect', 'forget', 'restore'].includes(body.action))
          throw new Error('Unknown tip feed request.');
        await update(body.provider, body.action, typeof body.token === 'string' ? body.token.trim() : '');
      }
      if (stopped) throw new Error('Profile changed. Reopen Channels.');
      return status();
    }
    return {
      request, start: () => Promise.allSettled(providers.map(provider => update(provider, 'restore'))),
      stop() { stopped = true; forward = false; for (const provider of providers) slots[provider].stop?.(); },
    };
  }
  let current: ReturnType<typeof create> | undefined;
  function stop() { current?.stop(); current = undefined; }
  async function start(profile: string | null) {
    stop();
    if (!profile) return;
    current = create(profile);
    await current.start();
  }
  async function request(body: any, profile: string) {
    if (!current || !profile || body?.profile !== profile) throw new Error('Enable tip feeds in this profile.');
    return current.request(body);
  }
  return { start, stop, request };
}
