import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { helix } from './twitch-auth.ts';
import { VIEWER_POLL_MS } from './types.ts';

type Rule = { enabled: boolean; minutes: number; high: number; low: number; up: number; down: number; min: number; max: number };
type Window = { start: number; ids: Set<string> };
const whole = (n: number, min = 1, max = 1_000_000_000) => Number.isInteger(n) && n >= min && n <= max;

export function validateRule(r: Rule): Rule {
  if (!r || typeof r.enabled !== 'boolean' || !whole(r.minutes, 1, 1440))
    throw new Error('Choose a whole number of minutes from 1 to 1440.');
  if (!whole(r.low, 0) || !whole(r.high) || r.low >= r.high)
    throw new Error('Use whole counts with the low count below the high count.');
  if (![r.up, r.down, r.min, r.max].every(n => whole(n)) || r.min >= r.max)
    throw new Error('Use positive whole steps and costs up to 1 billion. Minimum must be below maximum.');
  const { enabled, minutes, high, low, up, down, min, max } = r;
  return { enabled, minutes, high, low, up, down, min, max };
}

export function channelPoints(dir: string, owner: string, current: () => boolean, api = helix, now = Date.now) {
  const file = join(dir, 'channel-points.json');
  const path = '/channel_points/custom_rewards?broadcaster_id=' + encodeURIComponent(owner);
  const managed = async () => (await api('GET', path + '&only_manageable_rewards=true')).data;
  const windows = new Map<string, Window>();
  const results = new Map<string, string>();
  // A delivery can be repeated on the other side of a window boundary.
  const recent = new Set<string>();
  let rules = new Map<string, Rule>();
  let storageError = '';
  try {
    const saved = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    for (const [id, rule] of Object.entries(saved[owner] ?? {})) rules.set(id, validateRule(rule as Rule));
  } catch {
    rules.clear();
    storageError = 'Cannot read channel-points.json. Check the profile settings and restart.';
  }

  let feedError = 'Waiting for the Twitch redemption feed.';
  let connectedAt = 0;
  let stream = '';
  let last = 0;
  let generation = 0;
  let busy = false;
  function reset() {
    windows.clear();
    stream = '';
    generation++;
  }
  function feed(problem: string) {
    reset();
    feedError = problem;
    connectedAt = now();
  }
  function redeem(event: any) {
    const w = windows.get(event?.reward?.id);
    if (!w || !current() || event.broadcaster_user_id !== owner || !event.id) return;
    // Use EventSub alone, including redemptions that also appear in chat.
    if (recent.has(event.id) || !(Date.parse(event.redeemed_at) >= w.start)) return;
    recent.add(event.id);
    if (recent.size > 5000) recent.delete(recent.values().next().value!);
    w.ids.add(event.id);
  }

  // The signed-in viewer poll confirms the same live broadcast every 30 seconds.
  // Only completed observations can trigger a write. Never catch up missed windows.
  async function observe(id: string | undefined, checked: number) {
    if (!current() || feedError || !id || checked < connectedAt || now() - checked > VIEWER_POLL_MS) return reset();
    if (stream !== id || checked - last > VIEWER_POLL_MS * 1.5 || checked < last) reset();
    stream = id;
    last = checked;
    if (busy || !Array.from(rules.values()).some(r => r.enabled)) return;
    const version = generation;
    const snapshot = rules;
    const valid = () => current() && version === generation && now() - checked < VIEWER_POLL_MS;
    // Start collecting before the network round trip. Discard these counts if
    // Twitch reports that the reward was unavailable or the check fails.
    for (const [key, rule] of snapshot) {
      if (rule.enabled && !windows.has(key)) windows.set(key, { start: checked, ids: new Set() });
    }
    busy = true;
    try {
      const rewards = await managed();
      if (!valid()) return reset();
      for (const [key, r] of snapshot) {
        if (!r.enabled || rules.get(key) !== r) continue;
        const reward = rewards.find((item: any) => item.id === key);
        if (!reward?.is_enabled || reward.is_paused || reward.is_in_stock === false ||
            !whole(reward.cost, r.min, r.max)) {
          windows.delete(key);
          results.set(key, 'Paused. Check availability, ownership and cost limits.');
          continue;
        }
        const w = windows.get(key);
        if (!w || checked - w.start < r.minutes * 60_000) continue;
        windows.set(key, { start: checked, ids: new Set() });
        const count = w.ids.size;
        const delta = count >= r.high ? r.up : count <= r.low ? -r.down : 0;
        const cost = Math.max(r.min, Math.min(r.max, reward.cost + delta));
        if (cost === reward.cost) {
          results.set(key, count + ' redemptions. Cost unchanged.');
          continue;
        }
        if (!valid()) return reset();
        try {
          await api('PATCH', path + '&id=' + encodeURIComponent(key), { cost });
          results.set(key, count + ' redemptions. Changed ' + reward.cost + ' to ' + cost + '.');
        } catch (err) {
          results.set(key, 'Cost update failed. ' + (err as Error).message);
        }
        if (!valid()) return reset();
      }
    } catch (err) {
      reset();
      for (const key of rules.keys()) results.set(key, 'Reward check failed. ' + (err as Error).message);
    } finally { busy = false; }
  }

  async function list(canManage: boolean) {
    const all = (await api('GET', path)).data;
    const owned = new Set(canManage ? (await managed()).map((r: any) => r.id) : []);
    return {
      status: storageError || (!canManage && 'Read only. Signed in, but permission to manage Channel Points rewards is missing.') || feedError || (!stream ? 'Waiting for a live Twitch stream.' : 'Live on Twitch.'),
      rewards: all.map(({ id, title, cost, is_enabled, is_paused }: any) => ({
        id, title, cost, available: is_enabled && !is_paused, manageable: owned.has(id),
        rule: rules.get(id), count: windows.get(id)?.ids.size, result: results.get(id),
      })),
    };
  }

  async function save(id: string, input: Rule) {
    if (storageError) throw new Error(storageError);
    const rule = validateRule(input);
    // A local opt-out must work even when Twitch is unavailable.
    if (rule.enabled || !rules.has(id)) {
      const reward = (await managed()).find((r: any) => r.id === id);
      if (!reward) throw new Error('Only rewards created by this Twitch app can be managed.');
      if (rule.enabled && !whole(reward.cost, rule.min, rule.max)) throw new Error('Include the current cost in the limits.');
    }
    if (!current()) throw new Error('Channel or profile changed. Refresh the list.');
    const saved = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    const next = new Map(rules).set(id, rule);
    saved[owner] = Object.fromEntries(next);
    mkdirSync(dir, { recursive: true });
    writeFileSync(file + '.tmp', JSON.stringify(saved, null, 2));
    renameSync(file + '.tmp', file);
    rules = next;
    windows.delete(id);
    results.delete(id);
  }

  async function create(body: any) {
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!title || title.length > 45 || prompt.length > 200 || !whole(body.cost))
      throw new Error('Use a title up to 45 characters, a prompt up to 200 and a whole cost from 1 to 1 billion.');
    if (!current()) throw new Error('Refresh the channel first.');
    await api('POST', path, { title, prompt, cost: body.cost, is_user_input_required: body.input === true });
  }
  return { feed, redeem, observe, list, save, create };
}
