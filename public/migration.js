// Read only the export fields we recognize. No paths, URLs, expressions or code are evaluated.
export const maxBytes = 8 * 1024 * 1024;
const invalid = () => { throw new Error('Choose a Streamer.bot export or SAMMI deck or button JSON.'); };
const tooLarge = () => { throw new Error('Export a smaller selection (8 MB unpacked, up to 500 items).'); };

async function unpack(text) {
  if (text.startsWith('U0JB')) {
    let bytes;
    try { bytes = Uint8Array.from(atob(text), c => c.charCodeAt(0)); } catch { invalid(); }
    if (String.fromCharCode(...bytes.slice(0, 4)) !== 'SBAE') invalid();
    const stream = new Blob([bytes.subarray(4)]).stream().pipeThrough(new DecompressionStream('gzip'));
    const reader = stream.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let size = 0;
    text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((size += value.length) > maxBytes) {
        await reader.cancel();
        tooLarge();
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  }
  return JSON.parse(text);
}

export const simple = value => typeof value === 'string' && value.length <= 500 &&
  !/[\x00-\x1f\u202a-\u202e\u2066-\u2069]|\b(?:bearer\s+|oauth:|(?:token|password|secret|api[_-]?key)\s*[:=])|\/webhooks?\//i.test(value);
const label = (value, fallback) => simple(value) && value.trim() ? value.trim().slice(0, 60).trimEnd() : fallback;
const skip = (name, reason) => ({ name, reason });
const complex = 'Rebuild this item manually. It has extra steps, restrictions or an unsupported trigger.';

export function reply(name, trigger, text, cooldownSeconds = 5) {
  if (!simple(text) || !text.trim() || /^[/.]/.test(text.trim()) || /[{}]|%\w+%|\/\$|\$\(/.test(text))
    return skip(name, 'Review the message manually. Only plain chat text can move.');
  if (trigger === undefined) {
    if (text.length > 300) return skip(name, 'Shorten this draft to 300 characters.');
    return { name, draft: { name, trigger: { type: 'manual' }, steps: [{ type: 'draft', text: text.trim() }] } };
  }
  if (!simple(trigger) || trigger.toLowerCase().length > 30 || !/^![\p{L}\p{N}_-]+$/u.test(trigger) || trigger.length > 30 ||
      !Number.isInteger(cooldownSeconds) || cooldownSeconds < 0 || cooldownSeconds > 3600)
    return skip(name, 'Use a single command like !links and a cooldown of up to one hour.');
  return { name, command: { trigger: trigger.toLowerCase(), response: text.trim(), enabled: false,
    platforms: ['twitch'], permission: 'everyone', cooldownSeconds } };
}

function streamer(data) {
  const commands = data.commands ?? [];
  if (!Array.isArray(commands) || !Array.isArray(data.actions)) invalid();
  if (commands.length + data.actions.length > 500) tooLarge();
  const ids = new Map();
  for (const c of commands) {
    if (typeof c?.id === 'string' && c.id) ids.set(c.id, ids.has(c.id) ? null : c);
  }
  const linked = new Set();
  const rows = data.actions.map((a, i) => {
    const name = label(a?.name, 'Action ' + (i + 1));
    const steps = a?.actions ?? a?.subActions;
    const t = a?.triggers;
    if (!Array.isArray(steps) || steps.length !== 1 || steps[0]?.type !== 10 ||
        steps[0].enabled === false || !Array.isArray(t) || t.length > 1 || a.randomAction)
      return skip(name, complex);
    if (!t.length) return reply(name, undefined, steps[0].text);
    const c = ids.get(t[0]?.commandId);
    if (t[0]?.type !== 401 || t[0].enabled === false || !c || typeof c.command !== 'string' ||
        c.mode || c.location || c.caseSensitive || c.userCooldown || c.grantType ||
        c.permittedGroups?.length || c.permittedUsers?.length ||
        (c.sources && (!Array.isArray(c.sources) || c.sources.length !== 1 || c.sources[0] !== 0)))
      return skip(name, complex);
    linked.add(c);
    return reply(name, c.command, steps[0].text, c.globalCooldown);
  });
  for (const c of commands) {
    if (!linked.has(c)) rows.push(skip(label(c?.name, 'Command'), 'No single supported reply linked to this command.'));
  }
  for (const [kind, items] of Object.entries(data)) {
    if (kind === 'actions' || kind === 'commands' || !Array.isArray(items) || !items.length) continue;
    if (rows.length + items.length > 500) tooLarge();
    for (const item of items) rows.push(skip(label(item?.name, 'Other item'), 'Only chat replies can move.'));
  }
  return rows;
}

function sammi(buttons) {
  if (buttons.length > 500) tooLarge();
  return buttons.map((b, i) => {
    const name = label(b?.text, label(b?.button_id, 'Button ' + (i + 1)));
    const t = b?.triggers;
    if (!Array.isArray(b?.command_list) || !Array.isArray(t) || t.length > 1 || b.release_list?.length ||
        b.switch_deck && b.switch_deck !== 'None') return skip(name, complex);
    // SAMMI 4, 5 and 6 are editor notes and group headings.
    const steps = b.command_list.filter(s => ![4, 5, 6].includes(s?.cmd));
    if (steps.length !== 1 || steps[0]?.cmd !== 148 || steps[0].dis || steps[0].b1 || steps[0].ms)
      return skip(name, complex);
    if (!t.length) return reply(name, undefined, steps[0].b0);
    const chat = t[0];
    if (chat?.trg !== 0 || typeof chat.message !== 'string' || chat.case_sensitive || chat.user_name ||
        chat.sub || chat.moderator || chat.vip || chat.broadcaster || chat.founder) return skip(name, complex);
    return reply(name, chat.message, steps[0].b0);
  });
}

export async function convertExport(input) {
  if (new TextEncoder().encode(input).length > maxBytes) tooLarge();
  let root;
  try {
    root = await unpack(input.trim());
    if (typeof root?.deck_data === 'string') root = JSON.parse(root.deck_data);
    if (typeof root?.button_data === 'string') root = JSON.parse(root.button_data);
  } catch (error) {
    if (error.message?.startsWith('Export a smaller')) throw error;
    invalid();
  }
  if (!root || typeof root !== 'object') invalid();
  const data = root.data ?? root;
  if (Array.isArray(data?.actions)) return { source: 'Streamer.bot', rows: streamer(data) };
  const buttons = root.button_list ?? (root.command_list ? [root] : null);
  if (Array.isArray(buttons)) return { source: 'SAMMI', rows: sammi(buttons) };
  invalid();
}

export function review(rows, { commands, actions, counters = [], plugins = [] }) {
  const words = new Set([...commands ?? [], ...counters, ...plugins.map(p => p.manifest?.command).filter(Boolean)]
    .flatMap(c => [c.trigger, ...c.aliases ?? []]).map(word => word.toLowerCase()));
  for (const action of actions ?? []) {
    if (action.trigger?.type === 'command') words.add(action.trigger.value.toLowerCase());
  }
  const names = new Set(actions?.map(a => a.name.toLowerCase()));
  let count = actions?.length ?? 0;
  return rows.map(row => {
    if (row.reason) return row;
    const command = row.command;
    if (!(command ? commands : actions))
      return skip(row.name, 'Turn on ' + (command ? 'Chat commands' : 'Automations') + ' in Profile → Features and try again.');
    const taken = command ? words : names;
    const key = command ? command.trigger : row.name.toLowerCase();
    if (taken.has(key)) return { ...skip(row.name, 'Already used here or earlier in this file · ' + key), conflict: true };
    if (!command && count++ >= 50) return skip(row.name, 'This profile can hold 50 automations.');
    taken.add(key);
    return row;
  });
}
