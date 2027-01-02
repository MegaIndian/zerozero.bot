// The chat screen. Gets chat from the local server and shows both platforms in one list.
const params = new URLSearchParams(location.search);
const overlay = params.has('overlay');
// A copied OBS link filters its own rows, including previews and replayed chat.
const overlayPlatforms = overlay && params.has('platforms') ? new Set(params.get('platforms').split(',')) : null;
if (overlay) document.body.classList.add('overlay');
// ?popout=chat or ?popout=activity: just that panel, in its own window (popout.js).
const popout = !overlay && ['chat', 'activity'].includes(params.get('popout')) ? params.get('popout') : null;
// A page that goes on stream: the overlay, or the see-through chat link (?popout=chat&seethrough=40).
const onStream = overlay || (popout === 'chat' && params.has('seethrough'));
if (popout) {
  document.body.classList.add('popout', `popout-${popout}`);
  document.title = `zerozero.bot · ${popout === 'chat' ? 'Chat' : 'Activity'}`;
}
// ?overlay=1&viewers=1 also shows the viewer counts above the chat on stream.
if (params.has('viewers')) document.body.classList.add('show-viewers');
// Look settings from the Overlays page: bg=transparent|RRGGBB, text=RRGGBB, size=10-64 (px), shadow=0.
if (overlay) {
  const hex = (v) => (/^[0-9a-f]{6}$/i.test(v || '') ? `#${v}` : null);
  if (hex(params.get('bg'))) document.body.style.background = hex(params.get('bg'));
  const textColor = hex(params.get('text'));
  if (textColor) {
    document.body.style.color = textColor;
    document.body.classList.toggle('dark-text', contrast(textColor, '#312108') < 4.5); // --highlight
  }
  const size = Number(params.get('size'));
  if (size >= 10 && size <= 64) document.documentElement.style.setProperty('--font-size', `${size}px`);
  if (params.get('shadow') === '0') document.body.classList.add('no-shadow');
}

const chat = document.getElementById('chat');
const resume = document.getElementById('resume');
const dialog = document.getElementById('settings');
const form = document.getElementById('settings-form');
const MAX_MESSAGES = 500;

let stickToBottom = true;
let followPosition = null;
let scrollRemainder = 0;
// Removing a moderated message, loading an emote or resizing a virtual row can
// fire scroll without any reader input. Only navigation can pause following.
let navigatingUntil = 0;
function chatNavigation() {
  navigatingUntil = performance.now() + 350;
}
chat.addEventListener('wheel', e => { if (e.deltaY < 0 && !e.ctrlKey) chatNavigation(); }, { passive: true });
chat.addEventListener('touchmove', chatNavigation, { passive: true });
chat.addEventListener('pointerdown', e => {
  if (e.target === chat || e.button === 1) chatNavigation();
});
chat.addEventListener('pointermove', e => { if (e.buttons) chatNavigation(); });
chat.addEventListener('keydown', e => {
  if (['ArrowUp', 'PageUp', 'Home', 'Tab'].includes(e.key) || (e.shiftKey && e.key === ' ')) chatNavigation();
});
chat.addEventListener('focusin', chatNavigation);
function followLatest() {
  navigatingUntil = 0;
  chat.scrollTop = chat.scrollHeight;
  followPosition = chat.scrollTop;
  stickToBottom = true;
  scrollRemainder = 0;
  chat.classList.remove('reading');
  resume.hidden = true;
}

const prefs = (() => {
  try { return JSON.parse((localStorage.getItem('zzb-prefs') ?? localStorage.getItem('osb-prefs')) || '{}'); } catch { return {}; }
})();
const savePrefs = () => { try { localStorage.setItem('zzb-prefs', JSON.stringify(prefs)); } catch {} };
const timeBox = document.getElementById('opt-time');
timeBox.checked = !!prefs.showTime;
document.body.classList.toggle('show-time', timeBox.checked);
timeBox.addEventListener('change', () => {
  prefs.showTime = timeBox.checked;
  document.body.classList.toggle('show-time', timeBox.checked);
  fitNames();
  savePrefs();
});

const chatStatus = new Map();
function showEmpty() {
  if (chat.querySelector(':scope > :not([data-chat], .empty)')) return;
  const p = chat.querySelector('.empty') || document.createElement('p');
  p.className = 'empty';
  const twitch = chatStatus.get('twitch');
  if (twitch?.state === 'connected') p.textContent = 'Connected to Twitch ' + twitch.detail + '. Waiting for messages. Chat works offline too.';
  else if (twitch?.state === 'error') p.textContent = 'Twitch chat unavailable. ' + twitch.detail;
  else if (twitch?.state === 'connecting') p.textContent = 'Connecting to Twitch chat ' + twitch.detail + '...';
  else if (twitch && [...chatStatus.values()].every(s => s.state === 'off')) p.textContent = 'Choose a channel in Channels to read chat.';
  else p.textContent = 'Waiting for chat...';
  if (!p.parentNode) chat.appendChild(p);
}

let chatSettings;
function updateChannels(settings) {
  if (chatSettings) {
    chatPace.flush();
    for (const row of chat.querySelectorAll('.msg[data-platform]:not([data-chat])')) {
      const key = row.dataset.platform + 'Channel';
      if (chatSettings[key] !== settings[key]) row.remove();
    }
  }
  chatSettings = settings;
  showEmpty();
  window.dispatchEvent(new CustomEvent('chat-settings', { detail: settings }));
}

// Readable on the dark background even when a Twitch name color is very dark.
function readableColor(hex) {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return null;
  const n = parseInt(hex.slice(1), 16);
  const r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (lum >= 90) return hex;
  const lift = (c) => Math.round(c + (255 - c) * 0.45);
  return `rgb(${lift(r)}, ${lift(g)}, ${lift(b)})`;
}

function rgb(hex) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}
// WCAG contrast between two #rrggbb colors: 1 (same) to 21 (black on white).
function contrast(a, b) {
  const [x, y] = [a, b].map((hex) => {
    const [r, g, bl] = rgb(hex).map((c) => (c <= 10 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  });
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
// The same hue, darkened until it reads on light mode's rows. Checked against the darkest
// of them (a hovered row, --hover), so the plain and highlighted ones pass too.
function darkName(hex) {
  let out = hex;
  for (let k = 0.98; contrast(out, '#f0f0f2') < 4.5; k -= 0.02) {
    out = `#${rgb(hex).map((c) => Math.round(c * k).toString(16).padStart(2, '0')).join('')}`;
  }
  return out;
}

const YT_NAME_COLORS = ['#ff8a80', '#ffd180', '#a7ffeb', '#80d8ff', '#b388ff', '#ccff90', '#ff80ab', '#ffe57f'];
function nameColor(msg) {
  let h = 0;
  for (const ch of msg.user) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const own = readableColor(msg.color);
  const dark = own || YT_NAME_COLORS[h % YT_NAME_COLORS.length];
  if (overlay) return dark;
  // light-dark() follows the system theme, so rows already on screen change with it.
  return `light-dark(${darkName(own ? msg.color : dark)}, ${dark})`;
}

// Which badge picture stands for each role label.
const BADGE_SET = { Streamer: 'broadcaster', Mod: 'moderator', VIP: 'vip', Sub: 'subscriber', Founder: 'founder', Verified: 'partner', Member: 'member' };

// The platform logo shown before a name (chat, overlay, Activity, TTS queue).
// Inline SVG in the brand colours; any other platform keeps a letter badge.
const PLATFORM_ICONS = {
  youtube: {
    label: 'YouTube',
    svg: '<svg viewBox="0 0 28 20" aria-hidden="true" focusable="false"><path fill="#FF0000" d="M27.4 3.1A3.5 3.5 0 0 0 24.9.6C22.7 0 14 0 14 0S5.3 0 3.1.6A3.5 3.5 0 0 0 .6 3.1C0 5.3 0 10 0 10s0 4.7.6 6.9a3.5 3.5 0 0 0 2.5 2.5C5.3 20 14 20 14 20s8.7 0 10.9-.6a3.5 3.5 0 0 0 2.5-2.5C28 14.7 28 10 28 10s0-4.7-.6-6.9z"/><path fill="#FFFFFF" d="M11.2 14.3 18.5 10l-7.3-4.3z"/></svg>',
  },
  twitch: {
    label: 'Twitch',
    svg: '<svg viewBox="0 0 2400 2800" aria-hidden="true" focusable="false"><path fill="#FFFFFF" d="M2200 1300l-400 400h-400l-350 350v-350H600V200h1600z"/><path fill="#9146FF" d="M500 0L0 500v1800h600v500l500-500h400l900-900V0H500zm1700 1300l-400 400h-400l-350 350v-350H600V200h1600v1100z"/><path fill="#9146FF" d="M1700 550h200v600h-200zM1150 550h200v600h-200z"/></svg>',
  },
};
function platformBadge(platform) {
  const span = document.createElement('span');
  const icon = PLATFORM_ICONS[platform];
  span.className = `src ${platform || ''}${icon ? ' icon' : ''}`.trim();
  if (icon) {
    span.setAttribute('role', 'img');
    span.setAttribute('aria-label', icon.label);
    span.title = icon.label;
    span.innerHTML = icon.svg;
  } else {
    const name = String(platform || '?');
    span.textContent = name.charAt(0).toUpperCase();
    span.title = name;
  }
  return span;
}

// Small icons for roles the platform sends without a picture. Coloured in style.css
// (.role-icon.Mod etc.); the role name is the tooltip and what screen readers say.
const STAR = '<path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z"/>';
const ROLE_ICON = {
  Streamer: '<path d="M2.5 7A2 2 0 0 1 4.5 5h9.5a2 2 0 0 1 2 2v2.2l5.5-3.4v12.4L16 14.8V17a2 2 0 0 1-2 2H4.5a2 2 0 0 1-2-2z"/>',
  Mod: '<path d="M21.7 17.6l-8.4-8.4c.8-2.1.4-4.6-1.4-6.3C10 1.1 7.3.7 5.1 1.7l4 4-2.8 2.8-4-4C1.2 6.7 1.7 9.4 3.5 11.3c1.8 1.8 4.2 2.2 6.3 1.4l8.4 8.4c.4.4 1 .4 1.3 0l2.1-2.1c.5-.4.5-1 .1-1.4z"/>',
  Verified: '<circle cx="12" cy="12" r="10"/><path d="M7 12.3l3.4 3.4L17.2 9" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  VIP: '<path d="M7 3h10l5 6-10 12L2 9z"/>',
  Member: STAR,
  Sub: STAR,
  Founder: STAR,
};
function roleIcon(role) {
  const svg = ROLE_ICON[role];
  if (!svg) return null;
  const span = document.createElement('span');
  span.className = `role-icon ${role}`;
  span.setAttribute('role', 'img');
  span.setAttribute('aria-label', role);
  span.title = role;
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">${svg}</svg>`;
  return span;
}

const chatTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
function renderMessage(msg) {
  const row = document.createElement('div');
  row.className = `msg ${msg.platform}${msg.kind === 'highlight' ? ' highlight' : ''}`;
  // Used by moderation.js (buttons) and applyModeration (greying out removed messages).
  row.dataset.platform = msg.platform;
  row.dataset.id = msg.id;
  if (msg.userId) row.dataset.userId = msg.userId;
  row.dataset.user = msg.user;
  if ((msg.badges || []).includes('Streamer')) row.dataset.streamer = '1';

  // Everything before the message sits in one centred strip (.head), so the logo,
  // badges and name line up with each other and with the first line of text.
  const head = document.createElement('span');
  head.className = 'head';
  row.appendChild(head);

  const time = document.createElement('span');
  time.className = 'time';
  time.textContent = Number.isFinite(msg.time) ? chatTime.format(msg.time) : '';
  head.appendChild(time);

  head.appendChild(platformBadge(msg.platform));

  // Badge pictures from the platform, then a small icon for any role without one
  // (YouTube owner, mod and verified only come as names). No text labels.
  const icons = msg.badgeIcons || [];
  for (const b of icons) {
    const img = document.createElement('img');
    img.className = 'badge-img';
    if (!onStream) img.loading = 'lazy';
    img.decoding = 'async';
    img.src = b.url;
    img.alt = b.title;
    img.title = b.title;
    img.referrerPolicy = 'no-referrer';
    head.appendChild(img);
  }
  const shown = new Set(icons.map((b) => b.id));
  for (const b of msg.badges || []) {
    if (shown.has(BADGE_SET[b]) || (b === 'Mod' && shown.has('lead_moderator'))) continue;
    const icon = roleIcon(b);
    if (icon) head.appendChild(icon);
  }

  const user = document.createElement('span');
  user.className = 'user';
  user.textContent = msg.user;
  user.title = msg.user; // a long name is cut short with ...; the full name on hover
  user.style.color = nameColor(msg);
  if (!overlay && !popout && !params.has('chat')) {
    row.style.setProperty('--avatar-color', user.style.color);
    window.showChatAvatar?.(row, msg);
  }
  // The name and its colon move as one when the header has no room left for them.
  const who = document.createElement('span');
  who.className = 'who';
  who.appendChild(user);
  head.appendChild(who);

  // "Name: message". The colon sits in the header right after the name, so a name cut
  // short reads "Name…:" rather than leaving a gap before the colon. A paid message
  // reads "Name [$5.00] message" (no colon): the pill sits in its own centred box after
  // the header, so in a narrow window it moves to the next line instead of squeezing
  // the name down to "...".
  if (msg.amount) {
    const paid = document.createElement('span');
    paid.className = 'paid';
    const amt = document.createElement('span');
    amt.className = 'amount';
    amt.textContent = msg.amount;
    paid.appendChild(amt);
    row.append(' ', paid, ' ');
  } else {
    const sep = document.createElement('span');
    sep.className = 'sep';
    sep.textContent = ':';
    who.appendChild(sep);
    row.appendChild(document.createTextNode(' '));
  }

  for (const part of msg.parts || []) {
    if (part.type === 'emote') {
      const img = document.createElement('img');
      img.className = 'emote';
      if (!onStream) img.loading = 'lazy';
      img.decoding = 'async';
      img.src = part.url;
      img.alt = part.alt;
      img.title = part.alt;
      img.referrerPolicy = 'no-referrer';
      row.appendChild(img);
    } else {
      row.appendChild(document.createTextNode(part.text));
    }
  }
  return row;
}

// A name cut short with "..." ends at a whole letter, which can leave up to a letter's
// width of empty space at the end of its box. Pull the colon back over that space so it
// sits right after the "...". Rechecked whenever the chat changes width.
// Chrome cuts between whole characters as people see them (an emoji family is one), so
// step through those, not single code units. Right-to-left names are cut from the other
// side, so they keep the colon where it is.
let measureCtx;
const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
function namePull(user) {
  const sep = user.nextElementSibling;
  if (!sep?.classList.contains('sep')) return null;
  // Don't force layout of older rows skipped by content-visibility: auto.
  if (user.checkVisibility && !user.checkVisibility({ contentVisibilityAuto: true })) return null;
  // The exact width: clientWidth is rounded, which can count a letter that isn't drawn.
  const box = user.getBoundingClientRect().width;
  const text = user.firstChild;
  if (!text || user.scrollWidth <= user.clientWidth || RTL.test(text.data)) return { sep, pull: 0 };
  measureCtx ||= document.createElement('canvas').getContext('2d');
  measureCtx.font = getComputedStyle(user).font;
  const dots = measureCtx.measureText('…').width;
  const range = document.createRange();
  range.setStart(text, 0);
  let shown = 0;
  let end = 0;
  const parts = graphemes ? Array.from(graphemes.segment(text.data), (g) => g.segment) : Array.from(text.data);
  for (const part of parts) {
    end += part.length;
    range.setEnd(text, end);
    const w = range.getBoundingClientRect().width;
    if (w + dots > box + 0.02) break; // layout rounds to 1/64 px
    shown = w;
  }
  return { sep, pull: Math.max(0, box - shown - dots) };
}
const setPull = (fit) => {
  if (fit) fit.sep.style.left = fit.pull >= 0.5 ? `${-fit.pull.toFixed(1)}px` : '';
};
const fitName = (user) => setPull(namePull(user));
// Measure every row first, then move the colons, so the page is laid out once, not once per row.
const fitNames = () => {
  const fits = Array.from(chat.querySelectorAll('.msg .head .user'), namePull);
  fits.forEach(setPull);
};
let lastChatWidth = 0;
new ResizeObserver(() => {
  if (chat.clientWidth !== lastChatWidth) {
    lastChatWidth = chat.clientWidth;
    fitNames();
  }
  if (popout === 'chat' && stickToBottom) followIncoming();
}).observe(chat);
document.fonts?.ready.then(fitNames);

// A message the banned list kept off the stream: never on the overlay; folded in the app.
// It keeps the message's account and ID, so Delete, Time out and Ban still work on it.
function renderHidden(msg, from) {
  const row = document.createElement('div');
  row.className = `msg ${msg.platform} banned-row`;
  row.dataset.platform = msg.platform;
  row.dataset.id = msg.id;
  if (msg.userId) row.dataset.userId = msg.userId;
  row.dataset.user = msg.user;
  if ((msg.badges || []).includes('Streamer')) row.dataset.streamer = '1';
  const note = document.createElement('span');
  note.className = 'banned-note';
  note.textContent = msg.hidden === 'list change'
    ? `${msg.user} changed the banned list (hidden from stream)`
    : 'Hidden from stream (banned word)';
  const show = document.createElement('button');
  show.type = 'button';
  show.className = 'banned-show';
  show.textContent = 'Show';
  show.addEventListener('click', () => {
    const full = renderMessage({ ...msg, hidden: undefined });
    if (row.classList.contains('removed')) {
      full.classList.add('removed');
      full.append(...row.querySelectorAll('.removed-tag'));
    }
    if (from) from.mark(full);
    Object.assign(full.dataset, row.dataset); // which chat it is in, and whether it is a Shared Chat copy
    row.replaceWith(full);
    const user = full.querySelector('.head .user');
    if (user) fitName(user);
  });
  row.append(note, show);
  return row;
}

// Insert immediately for moderation and replies, but measure and scroll once per
// frame. Bound the queue even when a hidden window stops receiving frames.
const newRows = [];
let layoutFrame = 0;
function layoutMessages() {
  layoutFrame = 0;
  const rows = newRows.splice(0);
  // Keep the row being read fixed when older messages expire from the buffer.
  // Browser scroll anchoring alone can drift as virtualized rows change height.
  let anchor, top;
  if (!overlay && (!stickToBottom || window.chatScrollPaused) && chat.childElementCount > MAX_MESSAGES) {
    const box = chat.getBoundingClientRect();
    anchor = document.elementsFromPoint(box.left + box.width / 2, box.top + 24)
      .find(el => el.parentNode === chat);
    top = anchor?.getBoundingClientRect().top;
  }
  // Count per chat so a busy friend's chat never pushes yours out.
  for (const id of new Set(rows.map(row => row.dataset.chat))) {
    const same = chat.querySelectorAll(id ? `:scope > [data-chat="${CSS.escape(id)}"]` : ':scope > :not([data-chat])');
    for (let i = 0; i < same.length - MAX_MESSAGES; i++) same[i].remove();
  }
  const fits = [];
  let visible = false;
  for (const row of rows) {
    if (row.parentNode !== chat || getComputedStyle(row).display === 'none') continue;
    visible = true;
    const user = row.querySelector('.head .user');
    if (user) fits.push(namePull(user));
  }
  fits.forEach(setPull);
  if (anchor?.isConnected) {
    // Keep fractional pixels from accumulating over many single-row removals.
    const target = chat.scrollTop + anchor.getBoundingClientRect().top - top + scrollRemainder;
    chat.scrollTop = target;
    scrollRemainder = Math.abs(target - chat.scrollTop) < 1 ? target - chat.scrollTop : 0;
  } else scrollRemainder = 0;
  if (!visible) return;
  followIncoming();
}

// Chat, commands, activity and Ask all respect the same scroll position.
function followIncoming() {
  // Keep the controls under the pointer while the moderator is choosing an action.
  if (overlay || document.body.classList.contains('game-overlay') || (stickToBottom && !window.chatScrollPaused && !chat.querySelector('#mod-tools:hover'))) followLatest();
  else resume.hidden = false;
}

/** `from`: whose chat it is, when it isn't yours (chats.js). */
function addMessage(msg, from = null, restored = false) {
  if (!from && msg.id && chat.querySelector('.msg:not([data-chat])[data-platform="' + CSS.escape(msg.platform) +
      '"][data-id="' + CSS.escape(msg.id) + '"]')) return;
  // Event rows arrive on the same feed as chat. Keep the desk and alert feeds intact.
  if (overlay && (msg.event || msg.kind === 'highlight' || msg.rewardId)) return;
  if (overlayPlatforms && !overlayPlatforms.has(msg.platform)) return;
  if (msg.hidden && onStream) return;
  const row = msg.hidden ? renderHidden(msg, from) : renderMessage(msg);
  if (!from) chat.querySelector('.empty')?.remove();
  else if (msg.hidden) row.dataset.chat = from.id;
  else from.mark(row);
  // Sign-in may finish after fresh messages have arrived.
  row.dataset.chatTime = msg.time;
  const newer = restored && liveChat &&
    [...chat.children].find(other => Number(other.dataset.chatTime) > msg.time);
  if (newer) chat.insertBefore(row, newer);
  else chat.appendChild(row);
  if (!overlay && !popout && !params.has('chat') && !msg.hidden) {
    const detail = { row, msg, from, restored };
    window.chatRowData?.set(row, detail);
    window.dispatchEvent(new CustomEvent('chat-row', { detail }));
  }
  if (!restored && !from && !msg.hidden) window.pluginChatRow?.(row, msg);
  if (!restored && liveChat && !onStream) chatPace.add(row);
  else revealRows([row]);
}

let liveChat = false;
const chatPace = createChatPace(revealRows);
function revealRows(rows) {
  for (const row of rows) row.hidden = false;
  if (!layoutFrame) layoutFrame = requestAnimationFrame(layoutMessages);
  newRows.push(...rows);
  if (newRows.length >= 256) {
    cancelAnimationFrame(layoutFrame);
    layoutMessages();
  }
}

// A timeout, ban or deleted message (from this app, another mod or the site itself).
// The app greys the messages out so you can see what was removed; the OBS overlay
// drops them, so nothing removed stays on stream.
const MOD_LABEL = { timeout: 'timed out', ban: 'removed', delete: 'deleted', clear: 'chat cleared' };
function applyModeration(ev, chatId = '') {
  if (ev.action === 'unban') return;
  const rows = [...chat.querySelectorAll(`.msg[data-platform="${ev.platform}"]`)].filter((row) => {
    if ((row.dataset.chat ?? '') !== chatId) return false;
    if (ev.action === 'clear') return true;
    if (ev.messageId && row.dataset.id === ev.messageId) return true;
    return ev.action !== 'delete' && ev.userId && row.dataset.userId === ev.userId;
  });
  // YouTube's own feed says only "removed by author" for both timeouts and bans.
  const label = ev.action === 'ban' && (ev.platform === 'twitch' || ev.by === 'app') ? 'banned' : MOD_LABEL[ev.action];
  for (const row of rows) {
    if (onStream) { row.remove(); continue; }
    if (row.classList.contains('removed')) continue;
    row.classList.add('removed');
    row.dataset.removal = ev.action;
    const tag = document.createElement('span');
    tag.className = 'removed-tag';
    tag.textContent = label;
    row.appendChild(tag);
  }
}

function setStatus(ev) {
  chatStatus.set(ev.platform, ev);
  showEmpty();
  if (['kick', 'tiktok'].includes(ev.platform)) {
    const filter = document.querySelector('#desk-filter [data-platform="' + ev.platform + '"]');
    filter.hidden = ev.state === 'off';
    if (filter.hidden && chat.dataset.platformFilter === ev.platform) document.querySelector('#desk-filter [data-platform="all"]').click();
  }
  const pill = document.getElementById(`status-${ev.platform}`);
  if (!pill) return;
  pill.dataset.state = ev.state;
  pill.querySelector('small').textContent = ev.detail;
  pill.title = pill.matches('button') ? ev.detail + ' - Open channel and sign-in settings' : ev.detail;
}

chat.addEventListener('scroll', () => {
  // The previous frame's programmatic scroll can arrive after more rows were
  // appended. Only an actual change of position should disengage following.
  const following = chat.scrollTop === followPosition;
  followPosition = null;
  if (following) return;
  // Allow fractional pixel rounding only. A single line back means reading.
  const atBottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight <= 1;
  if (!atBottom && stickToBottom && performance.now() >= navigatingUntil) {
    followIncoming();
    return;
  }
  stickToBottom = atBottom;
  chat.classList.toggle('reading', !stickToBottom);
  if (stickToBottom) resume.hidden = true;
});
resume.addEventListener('click', () => {
  window.dispatchEvent(new Event('chat-resume'));
  followLatest();
});

const viewers = { twitch: null, youtube: null };
const fmt = (n) => n.toLocaleString();

function setViewers(ev) {
  if (overlayPlatforms && !overlayPlatforms.has(ev.platform)) return;
  viewers[ev.platform] = ev.count;
  const pill = document.getElementById(`status-${ev.platform}`);
  const b = pill?.querySelector('.viewers');
  if (b) {
    b.hidden = ev.count == null;
    b.textContent = ev.count == null ? '' : fmt(ev.count);
    b.title = 'Live viewers';
  }
  const live = Object.values(viewers).filter((n) => n != null);
  const total = document.getElementById('viewers-total');
  total.hidden = live.length < 2;
  total.querySelector('.viewers').textContent = fmt(live.reduce((a, n) => a + n, 0));

  const ov = document.getElementById('overlay-viewers');
  ov.replaceChildren();
  for (const [p, cls, label] of [['twitch', 't', 'Twitch'], ['youtube', 'y', 'YouTube']]) {
    if (viewers[p] == null) continue;
    const span = document.createElement('span');
    span.className = cls;
    span.textContent = `${label} ${fmt(viewers[p])}`;
    ov.appendChild(span);
  }
  ov.hidden = live.length === 0;
}

function connect() {
  const restore = !onStream && !params.has('game') && popout !== 'activity';
  const events = new EventSource(restore ? '/events?recent=1' : '/events');
  events.onopen = () => window.dispatchEvent(new Event('chat-replay'));
  events.onmessage = (e) => {
    const ev = JSON.parse(e.data);
    if (ev.type === 'chat-settings') {
      if (restore) updateChannels(ev.settings);
      return;
    }
    if (ev.type === 'recent-chat') {
      if (restore) addMessage(ev.message, null, true);
      return;
    }
    if (ev.type === 'chat-live') liveChat = true;
    else if (ev.type === 'chat') addMessage(ev);
    else if (ev.type === 'status') setStatus(ev);
    else if (ev.type === 'viewers') setViewers(ev);
    else if (ev.type === 'moderation') applyModeration(ev);
    window.dispatchEvent(new CustomEvent('zzb-event', { detail: ev }));
  };
  events.onerror = () => {
    window.dispatchEvent(new Event('zzb-disconnected'));
    liveChat = false;
    chatPace.flush();
    for (const p of ['twitch', 'youtube']) {
      setStatus({ platform: p, state: 'error', detail: 'app not running' });
    }
  };
}

async function openSettings() {
  const s = await fetch('/api/settings').then((r) => r.json());
  form.twitchChannel.value = s.automaticTwitch ? '' : s.twitchChannel || '';
  form.twitchChannel.placeholder = s.automaticTwitch && s.twitchChannel
    ? 'Connected account: ' + s.twitchChannel : 'Channel name or twitch.tv link';
  form.youtubeChannel.value = s.youtubeChannel || '';
  if (form.kickChannel) form.kickChannel.value = s.kickChannel || '';
  if (form.tiktokChannel) form.tiktokChannel.checked = s.tiktokChannel === 'tikfinity';
  dialog.showModal();
}

document.getElementById('open-settings').addEventListener('click', openSettings);
async function showSetup(first) {
  try {
    const { openSetup } = await import('./setup-wizard.js');
    await openSetup(first);
  } catch {
    if (first) openSettings();
    else window.alert('Could not open setup. Reload the desk and try again.');
  }
}
document.getElementById('open-setup')?.addEventListener('click', () => showSetup(false));
// These same buttons move between the overview and sidebar as the window resizes.
if (!onStream && !popout) {
  for (const platform of ['twitch', 'youtube']) {
    document.getElementById('status-' + platform).addEventListener('click', () => {
      if (window.openChannelAccount) window.openChannelAccount(platform);
      else openSettings();
    });
  }
}
for (const b of dialog.querySelectorAll('#cancel-settings, [data-close]')) b.addEventListener('click', () => dialog.close());
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const saved = await fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      twitchChannel: form.twitchChannel.value,
      youtubeChannel: form.youtubeChannel.value,
      kickChannel: form.kickChannel?.value,
      tiktokChannel: form.tiktokChannel?.checked ? 'tikfinity' : '',
    }),
  });
  if (!saved.ok) return window.alert('Could not save channels. Try again.');
  updateChannels(await saved.json());
  dialog.close();
});

showEmpty();
// &demo=1: sample lines for the Overlays page preview (never in the link you copy).
if (params.has('demo')) {
  const now = Date.now();
  const text = (t) => [{ type: 'text', text: t }];
  [
    { platform: 'twitch', user: 'NightOwl', color: '#9ad0ff', badges: ['Sub'], parts: text('that cop came out of nowhere') },
    { platform: 'youtube', user: 'Priya', badges: [], parts: text('that jump was clean') },
    { platform: 'tiktok', user: 'Sky', badges: [], parts: text('one more try!') },
    { platform: 'kick', user: 'Maple', badges: [], parts: text('nice dodge') },
    { platform: 'twitch', user: 'modbot', color: '#3ccf7a', badges: ['Mod'], parts: text('!discord for the server link') },
    { platform: 'youtube', user: 'Marcus', badges: ['Member'], kind: 'highlight', amount: '$5.00', parts: text('get milk ready') },
  ].forEach((m, i) => addMessage({ type: 'chat', id: `demo${i}`, kind: 'message', time: now, ...m }));
}
// Let all desk modules subscribe before the server replays its status and chat.
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', connect, { once: true });
else connect();
if (!overlay && !popout && !params.has('chat')) {
  fetch('/api/settings?startup=1').then((r) => r.json()).then((s) => {
    if (!chatSettings) updateChannels(s);
    if (!chatSettings.twitchChannel && !s.twitchChannel && !s.youtubeChannel && !s.kickChannel && !s.tiktokChannel &&
        !params.has('game') && !params.has('popout')) showSetup(true);
  });
}
