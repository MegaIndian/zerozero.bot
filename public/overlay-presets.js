export const DEFAULTS = { bg: 'transparent', bgColor: '#000000', text: '#f5f5f5', size: 14, shadow: true, viewers: false, chat: '', platforms: '', width: 400, height: 480, dimensionsSet: false };

function bgValue(l) {
  if (l.bg === 'black') return '000000';
  if (l.bg === 'custom') return l.bgColor.slice(1);
  return 'transparent';
}

export function linkFor(l, id, origin) {
  const q = new URLSearchParams({ overlay: '1' });
  if (id) q.set('preset', id);
  if (l.platforms) q.set('platforms', l.platforms);
  if (l.dimensionsSet) {
    q.set('width', l.width);
    q.set('height', l.height);
  }
  if (l.chat) q.set('chat', l.chat);
  if (l.viewers) q.set('viewers', '1');
  if (l.bg !== 'transparent') q.set('bg', bgValue(l));
  if (l.text !== DEFAULTS.text) q.set('text', l.text.slice(1));
  if (l.size !== DEFAULTS.size) q.set('size', l.size);
  if (!l.shadow) q.set('shadow', '0');
  return `${origin}/?${q}`;
}

// A link is a snapshot. Its opaque ID distinguishes even two identical looks.
// The renderer needs neither this collection nor the streamer's private names.
export function loadLook(legacy) {
  const look = { ...DEFAULTS };
  // Old previews always used 400 x 600. Preserve that size without changing their links.
  if (legacy && legacy.height === undefined) look.height = 600;
  for (const key of Object.keys(look)) {
    if (typeof legacy?.[key] === typeof look[key]) look[key] = legacy[key];
  }
  return look;
}

export function loadPresets(raw, legacy) {
  if (raw === null) {
    const look = loadLook(legacy);
    const first = { id: crypto.randomUUID(), name: 'Main', look };
    return { active: first.id, items: [first] };
  }
  const state = JSON.parse(raw);
  // Older named overlays showed every platform and had no platform field.
  if (Array.isArray(state?.items)) {
    for (const item of state.items) {
      const look = item?.look;
      if (!look || typeof look !== 'object') continue;
      if (look.platforms === undefined) look.platforms = '';
      if (look.width === undefined && look.height === undefined) {
        Object.assign(look, { width: 400, height: 600, dimensionsSet: false });
      }
    }
  }
  if (!Array.isArray(state?.items) || !state.items.some(item => item.id === state.active) ||
      new Set(state.items.map(item => item.id)).size !== state.items.length ||
      !state.items.every(({ id, name, look }) => typeof id === 'string' && id &&
        typeof name === 'string' && name.trim() && look &&
        Object.keys(DEFAULTS).every(key => typeof look[key] === typeof DEFAULTS[key]))) {
    throw new Error('Invalid overlay collection');
  }
  return state;
}

export function current(state) {
  return state.items.find(item => item.id === state.active);
}

export function changePreset(state, action, value = '') {
  const item = current(state);
  if (action === 'remove') {
    if (state.items.length === 1) throw new Error('Keep at least one overlay.');
    const index = state.items.indexOf(item);
    state.items.splice(index, 1);
    state.active = state.items[Math.max(0, index - 1)].id;
    return;
  }

  const name = value.trim();
  if (!name || name.length > 48) throw new Error('Enter a name with 1 to 48 characters.');
  if (state.items.some(other => !(action === 'rename' && other === item) &&
      other.name.toLowerCase() === name.toLowerCase())) {
    throw new Error('That name is taken. Choose another.');
  }
  if (action === 'rename') {
    item.name = name;
    return;
  }
  const id = crypto.randomUUID();
  state.items.push({ id, name, look: { ...(action === 'duplicate' ? item.look : DEFAULTS) } });
  state.active = id;
}
