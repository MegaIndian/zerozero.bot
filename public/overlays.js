// The editor saves named looks locally. OBS only needs the copied URL.
import { DEFAULTS, changePreset, current, linkFor, loadPresets } from './overlay-presets.js';
if (new URLSearchParams(location.search).has('embed')) document.body.classList.add('embedded');

const $ = (id) => document.getElementById(id);
const SIZE = [400, 600];
let look = { ...DEFAULTS };
let presets, saved;
let storageKey = 'osb-overlay-look';

function warn(message) {
  $('save-warning').textContent = message;
  $('save-warning').hidden = false;
}

function persist() {
  if (!storageKey) return;
  try {
    if (presets && localStorage.getItem(storageKey) !== saved) {
      warn('Overlays changed in another window. Reload before editing. Your changes here are not saved.');
      return;
    }
    const data = JSON.stringify(presets || look);
    localStorage.setItem(storageKey, data);
    saved = data;
    $('save-warning').hidden = true;
  } catch {
    warn('Changes are not saved. Allow local storage or free up space, then try again.');
  }
}

function showSelection() {
  if (presets) {
    look = current(presets).look;
    $('preset').replaceChildren(...presets.items.map(item => new Option(item.name, item.id)));
    $('preset').value = presets.active;
    $('remove').disabled = presets.items.length === 1;
  }
  fillControls();
  update();
}

const actions = { new: 'Create overlay', duplicate: 'Save copy', rename: 'Save name', remove: 'Remove overlay' };
const form = $('preset-form');
const field = $('preset-name');
let action;

function cancel() {
  form.hidden = true;
  $('preset-error').textContent = '';
}
$('cancel').onclick = cancel;
$('preset').onchange = () => {
  cancel();
  presets.active = $('preset').value;
  look = current(presets).look;
  persist();
  fillControls();
  update();
};
for (const [id, label] of Object.entries(actions)) {
  $(id).onclick = () => {
    cancel();
    action = id;
    const name = current(presets).name;
    const removing = id === 'remove';
    field.disabled = field.parentElement.hidden = removing;
    field.value = id === 'rename' ? name : id === 'duplicate' ? name.slice(0, 43) + ' copy' : '';
    $('remove-warning').hidden = !removing;
    $('remove-warning').textContent = `Remove "${name}" from saved overlays? Existing OBS links will still work.`;
    $('confirm').textContent = label;
    form.hidden = false;
    if (removing) $('cancel').focus();
    else field.select();
  };
}
form.onsubmit = event => {
  event.preventDefault();
  try {
    changePreset(presets, action, field.value);
  } catch (error) {
    $('preset-error').textContent = error.message;
    field.focus();
    return;
  }
  cancel();
  persist();
  showSelection();
  $('preset').focus();
};

// ---- controls <-> look ----
function fillControls() {
  for (const r of document.querySelectorAll('input[name="bg"]')) r.checked = r.value === look.bg;
  $('bg-color').value = look.bgColor;
  $('bg-color').hidden = look.bg !== 'custom';
  $('text').value = look.text;
  $('size').value = look.size;
  $('shadow').checked = look.shadow;
  $('viewers').checked = look.viewers;
  const chats = $('chat-pick');
  chats.querySelector('[data-missing]')?.remove();
  chats.value = look.chat;
  // Do not change a saved chat when the chat list is temporarily unavailable.
  if (look.chat && !chats.value) {
    const missing = new Option('Unavailable chat (shows mine)', look.chat);
    missing.dataset.missing = '';
    chats.add(missing);
    chats.value = look.chat;
  }
  $('chat-field').hidden = chats.options.length === 1;
  $('size-out').textContent = `${look.size}px`;
}

function readControls() {
  look.bg = document.querySelector('input[name="bg"]:checked')?.value ?? 'transparent';
  look.bgColor = $('bg-color').value;
  look.text = $('text').value;
  look.size = Number($('size').value);
  look.shadow = $('shadow').checked;
  look.viewers = $('viewers').checked;
  look.chat = $('chat-pick').value;
  $('bg-color').hidden = look.bg !== 'custom';
  $('size-out').textContent = `${look.size}px`;
  persist();
  update();
}

// ---- link and preview ----
let previewTimer;
let lastPreview = '';
function update() {
  const link = linkFor(look, presets?.active, location.origin);
  $('link').value = link;
  $('obs-size').innerHTML = `Width <b>${SIZE[0]}</b> · Height <b>${SIZE[1]}</b> (any size works; chat fills it)`;
  // The preview loads the very same link, plus a few sample messages so it is never empty.
  const src = `${link}&demo=1`;
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    if (src !== lastPreview) $('preview').src = lastPreview = src;
    fitPreview();
  }, 150);
}

function fitPreview() {
  const [w, h] = SIZE;
  const scale = Math.min(1, ($('stage').clientWidth - 48) / w, 560 / h);
  const f = $('preview');
  f.style.width = `${w}px`;
  f.style.height = `${h}px`;
  f.style.transform = `scale(${scale})`;
  $('frame-box').style.width = `${w * scale}px`;
  $('frame-box').style.height = `${h * scale}px`;
}
window.addEventListener('resize', fitPreview);
// Browsers paint an opaque backdrop behind an iframe whose colour scheme differs from the page around it,
// which would hide "transparent". Match the frame to the page it loaded (OBS itself is not affected).
$('preview').addEventListener('load', () => {
  try {
    const doc = $('preview').contentDocument;
    $('preview').style.colorScheme = getComputedStyle(doc.documentElement).colorScheme || 'normal';
  } catch {}
});

async function copy(text, button) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const t = document.createElement('textarea');
    t.value = text;
    document.body.appendChild(t);
    t.select();
    document.execCommand('copy');
    t.remove();
  }
  const label = button.textContent;
  button.textContent = 'Copied ✓';
  button.classList.add('done');
  setTimeout(() => { button.textContent = label; button.classList.remove('done'); }, 1500);
}

// ---- wiring ----
const controls = document.querySelectorAll('.settings-col input, .settings-col select, #reset-look, #copy');
for (const control of controls) control.disabled = true;
for (const el of document.querySelectorAll('.settings-col input, .settings-col select')) el.addEventListener('input', readControls);
$('backdrop').addEventListener('change', (e) => {
  $('stage').dataset.backdrop = e.target.value;
  try { localStorage.setItem('osb-overlay-backdrop', e.target.value); } catch {}
});
try {
  const b = localStorage.getItem('osb-overlay-backdrop');
  if (b) { $('backdrop').value = b; $('stage').dataset.backdrop = b; }
} catch {}
$('reset-look').addEventListener('click', () => {
  Object.assign(look, DEFAULTS);
  persist(); fillControls(); update();
});
$('copy').addEventListener('click', (e) => copy($('link').value, e.currentTarget));
$('link').addEventListener('focus', (e) => e.target.select());

// Friends' chats and combined ones (chats.js), when there are any. Yours is the default.
async function loadChats() {
  const s = await fetch('/api/chats').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const found = [...(s?.groups ?? []), ...(s?.chats ?? [])];
  for (const c of found) $('chat-pick').add(new Option(c.label, c.id));
}

async function start() {
  const [profile] = await Promise.all([
    fetch('/api/profiles').then(r => r.ok ? r.json() : null).catch(() => null),
    loadChats(),
  ]);
  try {
    if (profile?.features.some(f => f.id === 'overlayPresets' && f.on)) {
      storageKey = 'osb-overlay-presets:' + profile.active;
      saved = localStorage.getItem(storageKey);
      const legacy = saved === null ? JSON.parse(localStorage.getItem('osb-overlay-look')) : null;
      presets = loadPresets(saved, legacy);
      $('presets').hidden = false;
      if (saved === null) persist();
    } else {
      Object.assign(look, JSON.parse(localStorage.getItem(storageKey)));
    }
  } catch {
    warn('Could not read saved overlays. Reload to try again. Changes here will not be saved.');
    storageKey = null;
  }
  showSelection();
  for (const control of controls) control.disabled = false;
}

start();
