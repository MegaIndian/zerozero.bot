// Overlays page: change how the chat overlay looks, see it live, copy the link for OBS.
// The look lives in the link itself, so OBS needs nothing else. Your last choices are kept in this browser.
if (new URLSearchParams(location.search).has('embed')) document.body.classList.add('embedded');
const $ = (id) => document.getElementById(id);

const DEFAULTS = { bg: 'transparent', bgColor: '#000000', text: '#f5f5f5', size: 14, shadow: true, viewers: false, chat: '' };
const SIZE = [400, 600];

function bgValue(l) {
  if (l.bg === 'black') return '000000';
  if (l.bg === 'custom') return l.bgColor.slice(1);
  return 'transparent';
}

function linkFor(l) {
  const q = new URLSearchParams({ overlay: '1' });
  if (l.chat) q.set('chat', l.chat);
  if (l.viewers) q.set('viewers', '1');
  if (l.bg !== 'transparent') q.set('bg', bgValue(l));
  if (l.text !== DEFAULTS.text) q.set('text', l.text.slice(1));
  if (l.size !== DEFAULTS.size) q.set('size', l.size);
  if (!l.shadow) q.set('shadow', '0');
  return `${location.origin}/?${q}`;
}

// ---- saved choices (this browser only) ----
let look = { ...DEFAULTS };
try { look = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('osb-overlay-look') || '{}') }; } catch {}
const persist = () => {
  try { localStorage.setItem('osb-overlay-look', JSON.stringify(look)); } catch {}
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
  $('chat-pick').value = look.chat;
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
  const link = linkFor(look);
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
  look = { ...DEFAULTS };
  persist(); fillControls(); update();
});
$('copy').addEventListener('click', (e) => copy($('link').value, e.currentTarget));
$('link').addEventListener('focus', (e) => e.target.select());

// Friends' chats and combined ones (chats.js), when there are any. Yours is the default.
async function loadChats() {
  const s = await fetch('/api/chats').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const found = [...(s?.groups ?? []), ...(s?.chats ?? [])];
  for (const c of found) $('chat-pick').add(new Option(c.label, c.id));
  $('chat-field').hidden = !found.length;
  if (s && !found.some((c) => c.id === look.chat)) look.chat = ''; // it was removed
  if (!s) look.chat = '';
}

loadChats().then(() => {
  fillControls();
  update();
});
