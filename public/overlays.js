// Overlays page: pick a Browser Source, change its look, see it live, copy the link for OBS.
// The look lives in the link itself, so OBS needs nothing else. Your last choices are kept in this browser.
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const dockMode = params.get('dock') === 'ladder';
if (dockMode) document.body.classList.add('dock');

const SOURCES = {
  ladder: {
    path: '/ladder.html',
    defaults: { bg: 'transparent', bgColor: '#000000', card: '#111111', cardAlpha: 94, text: '#f5f5f5', accent: '#346bf1', scale: 100, icon: 'pepper', counter: true },
    size: (l) => [Math.ceil((340 * l.scale) / 100), Math.ceil((230 * l.scale) / 100)],
    query(l) {
      const q = new URLSearchParams();
      q.set('bg', bgValue(l));
      const d = this.defaults;
      for (const k of ['card', 'text', 'accent']) if (l[k] !== d[k]) q.set(k, l[k].slice(1));
      if (l.cardAlpha !== d.cardAlpha) q.set('cardAlpha', l.cardAlpha);
      if (l.scale !== 100) q.set('scale', l.scale);
      if (l.icon !== 'pepper') q.set('icon', l.icon);
      if (!l.counter) q.set('counter', '0');
      return q;
    },
  },
  chat: {
    path: '/',
    defaults: { bg: 'transparent', bgColor: '#000000', text: '#f5f5f5', size: 14, shadow: true, viewers: false },
    size: () => [400, 600],
    query(l) {
      const q = new URLSearchParams({ overlay: '1' });
      if (l.viewers) q.set('viewers', '1');
      if (l.bg !== 'transparent') q.set('bg', bgValue(l));
      if (l.text !== this.defaults.text) q.set('text', l.text.slice(1));
      if (l.size !== this.defaults.size) q.set('size', l.size);
      if (!l.shadow) q.set('shadow', '0');
      return q;
    },
  },
};

function bgValue(l) {
  if (l.bg === 'black') return '000000';
  if (l.bg === 'custom') return l.bgColor.slice(1);
  return 'transparent';
}

// ---- saved choices (this browser only) ----
let saved = {};
try { saved = JSON.parse(localStorage.getItem('osb-overlay-looks') || '{}'); } catch {}
const looks = {};
for (const [name, s] of Object.entries(SOURCES)) looks[name] = { ...s.defaults, ...(saved[name] || {}) };
let current = dockMode ? 'ladder' : saved.current in SOURCES ? saved.current : 'ladder';
const persist = () => {
  try { localStorage.setItem('osb-overlay-looks', JSON.stringify({ ...looks, current })); } catch {}
};

// ---- controls <-> look ----
const COLOR_IDS = ['card', 'accent', 'text'];
function fillControls() {
  const l = looks[current];
  document.body.dataset.source = current;
  for (const tab of document.querySelectorAll('.tabs button')) tab.setAttribute('aria-selected', String(tab.dataset.source === current));
  for (const r of document.querySelectorAll('input[name="bg"]')) r.checked = r.value === l.bg;
  $('bg-color').value = l.bgColor;
  $('bg-color').hidden = l.bg !== 'custom';
  for (const id of COLOR_IDS) if (l[id]) $(id).value = l[id];
  if (current === 'ladder') {
    $('cardAlpha').value = l.cardAlpha;
    $('scale').value = l.scale;
    $('counter').checked = l.counter;
    for (const r of document.querySelectorAll('input[name="icon"]')) r.checked = r.value === l.icon;
  } else {
    $('size').value = l.size;
    $('shadow').checked = l.shadow;
    $('viewers').checked = l.viewers;
  }
  showOutputs();
}

function showOutputs() {
  const l = looks[current];
  $('cardAlpha-out').textContent = `${l.cardAlpha ?? 94}%`;
  $('scale-out').textContent = `${l.scale ?? 100}%`;
  $('size-out').textContent = `${l.size ?? 15}px`;
}

function readControls() {
  const l = looks[current];
  l.bg = document.querySelector('input[name="bg"]:checked')?.value ?? 'transparent';
  l.bgColor = $('bg-color').value;
  $('bg-color').hidden = l.bg !== 'custom';
  if (current === 'ladder') {
    for (const id of COLOR_IDS) l[id] = $(id).value;
    l.cardAlpha = Number($('cardAlpha').value);
    l.scale = Number($('scale').value);
    l.counter = $('counter').checked;
    l.icon = document.querySelector('input[name="icon"]:checked')?.value ?? 'pepper';
  } else {
    l.text = $('text').value;
    l.size = Number($('size').value);
    l.shadow = $('shadow').checked;
    l.viewers = $('viewers').checked;
  }
  showOutputs();
  persist();
  update();
}

// ---- link and preview ----
function linkFor(name) {
  const s = SOURCES[name];
  return `${location.origin}${s.path}?${s.query(looks[name])}`;
}

let previewTimer;
let lastPreview = '';
function update() {
  const link = linkFor(current);
  $('link').value = link;
  const [w, h] = SOURCES[current].size(looks[current]);
  $('obs-size').innerHTML = `Width <b>${w}</b> · Height <b>${h}</b>${current === 'chat' ? ' (any size works; chat fills it)' : ''}`;
  // The preview loads the very same link; chat also gets a few sample messages so it is never empty.
  const src = current === 'chat' ? `${link}&demo=1` : link;
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    if (src !== lastPreview) $('preview').src = lastPreview = src;
    fitPreview(w, h);
  }, 150);
}

function fitPreview(w, h) {
  const stage = $('stage');
  const room = stage.clientWidth - 48;
  const scale = Math.min(1, room / w, 560 / h);
  const f = $('preview');
  f.style.width = `${w}px`;
  f.style.height = `${h}px`;
  f.style.transform = `scale(${scale})`;
  $('frame-box').style.width = `${w * scale}px`;
  $('frame-box').style.height = `${h * scale}px`;
}
window.addEventListener('resize', () => fitPreview(...SOURCES[current].size(looks[current])));
// Browsers paint an opaque backdrop behind an iframe whose colour scheme differs from the page around it,
// which would hide "transparent". Match the frame to whatever page it loaded (OBS itself is not affected).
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
for (const tab of document.querySelectorAll('.tabs button')) {
  tab.addEventListener('click', () => { current = tab.dataset.source; persist(); fillControls(); update(); });
}
for (const el of document.querySelectorAll('.settings-col .panel:first-child input')) el.addEventListener('input', readControls);
$('backdrop').addEventListener('change', (e) => {
  $('stage').dataset.backdrop = e.target.value;
  try { localStorage.setItem('osb-overlay-backdrop', e.target.value); } catch {}
});
try {
  const b = localStorage.getItem('osb-overlay-backdrop');
  if (b) { $('backdrop').value = b; $('stage').dataset.backdrop = b; }
} catch {}
$('reset-look').addEventListener('click', () => {
  looks[current] = { ...SOURCES[current].defaults };
  persist(); fillControls(); update();
});
$('copy').addEventListener('click', (e) => copy($('link').value, e.currentTarget));
$('link').addEventListener('focus', (e) => e.target.select());
$('dock-link').value = `${location.origin}/overlays.html?dock=ladder`;
$('copy-dock').addEventListener('click', (e) => copy($('dock-link').value, e.currentTarget));

// ---- ladder: live state, buttons, rung editor ----
const post = (path, body = {}) =>
  fetch(`/api/ladder/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then((r) => r.json());

let ladder = null;
let editorDirty = false;
let resetArmed = null;
for (const b of document.querySelectorAll('[data-act]')) {
  b.addEventListener('click', () => {
    if (b.dataset.act === 'reset' && !resetArmed) {
      b.textContent = 'Sure? Click again';
      b.classList.add('confirming');
      resetArmed = setTimeout(() => { resetArmed = null; b.textContent = 'Reset'; b.classList.remove('confirming'); }, 3000);
      return;
    }
    if (b.dataset.act === 'reset') { clearTimeout(resetArmed); resetArmed = null; b.textContent = 'Reset'; b.classList.remove('confirming'); }
    post(b.dataset.act);
  });
}

function showLadder() {
  const { rungs, pos, caught } = ladder;
  const next = pos < rungs.length ? rungs[pos].name : 'none (ladder done)';
  $('ladder-status').innerHTML = `Caught <b>${caught}</b> · rung <b>${pos}/${rungs.length}</b> · next: <b></b>`;
  $('ladder-status').lastElementChild.textContent = next;
  if (!editorDirty) fillEditor(ladder.title, rungs);
}

function fillEditor(title, rungs) {
  $('ladder-title').value = title;
  const box = $('rungs');
  box.replaceChildren();
  rungs.forEach((r) => addRungRow(r));
  renumber();
}

function addRungRow(r = { name: '', detail: '', color: '#888888' }) {
  const row = document.createElement('div');
  row.className = 'rung-row';
  row.innerHTML = '<span class="n"></span><input type="color"><input placeholder="Name" maxlength="24"><input placeholder="Detail (optional)" maxlength="24"><button type="button" title="Remove">✕</button>';
  const [color, name, detail] = row.querySelectorAll('input');
  color.value = r.color; name.value = r.name; detail.value = r.detail;
  row.querySelector('button').addEventListener('click', () => { row.remove(); renumber(); markDirty(); });
  $('rungs').appendChild(row);
}
const renumber = () => [...$('rungs').children].forEach((row, i) => { row.querySelector('.n').textContent = i + 1; });
const markDirty = () => { editorDirty = true; $('rungs-msg').textContent = 'Not saved yet.'; };
$('rungs').addEventListener('input', markDirty);
$('ladder-title').addEventListener('input', markDirty);
$('add-rung').addEventListener('click', () => {
  if ($('rungs').children.length >= 10) return;
  addRungRow(); renumber(); markDirty();
});
$('default-rungs').addEventListener('click', () => {
  fillEditor('Pepper Ladder', [
    { name: 'Banana', detail: '<500 SHU', color: '#f4d33a' }, { name: 'Jalapeño', detail: '2.5k–8k SHU', color: '#3f9a3a' },
    { name: 'Serrano', detail: '10k–23k SHU', color: '#2a7a2c' }, { name: 'Habanero', detail: '100k–350k SHU', color: '#ff8a1a' },
    { name: 'Ghost', detail: '~1M SHU', color: '#c4121c' },
  ]);
  markDirty();
});
$('save-rungs').addEventListener('click', async () => {
  const rungs = [...$('rungs').children].map((row) => {
    const [color, name, detail] = row.querySelectorAll('input');
    return { color: color.value, name: name.value, detail: detail.value };
  }).filter((r) => r.name.trim());
  if (!rungs.length) { $('rungs-msg').textContent = 'Add at least one rung with a name.'; return; }
  editorDirty = false;
  await post('set', { title: $('ladder-title').value, rungs });
  $('rungs-msg').textContent = 'Saved. The overlay has updated.';
});

const events = new EventSource('/api/ladder/events');
events.onmessage = (e) => { ladder = JSON.parse(e.data); showLadder(); };
events.onerror = () => { $('ladder-status').textContent = 'Open Stream Bot is not running. Start it with npm start.'; };

fillControls();
update();
