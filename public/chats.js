// Other people's chats: a tab for each friend's chat next to yours, and combined tabs that show
// the chats you picked as one list. The messages sit in the same #chat list as yours, marked
// with data-chat; a tab only changes which ones are shown. Read-only.
// /?chat=<id> opens one tab by itself, for a second window or an OBS dock. The overlay shows your
// chat only, unless its link has chat=<id> too (picked on the Overlays page).
(() => {
  const params = new URLSearchParams(location.search);
  if (params.has('overlay') && !params.get('chat')) return;
  const MINE = 'mine';
  const KEY = 'zzb-chat-tab';
  const COLORS = ['light-dark(#0f766e, #2dd4bf)', 'light-dark(#be185d, #f472b6)', 'light-dark(#a16207, #facc15)', 'light-dark(#1d4ed8, #7cb2ff)', 'light-dark(#7e22ce, #c99bff)', 'light-dark(#c2410c, #fb923c)'];

  const $ = (id) => document.getElementById(id);
  const list = $('chat');
  const bar = $('chats');
  const main = $('main');
  const css = document.head.appendChild(document.createElement('style'));
  const note = el('p', { id: 'chats-note', hidden: true });
  bar.after(note);

  const solo = params.get('chat');
  document.body.classList.toggle('solo-chat', !!solo);
  let chats = []; // [{ id, platform, label, state, detail }]
  let groups = []; // [{ id, name, label, chats: [ids] }]
  let max = 0;
  let before = null;
  const opened = Date.now();
  const unread = new Map();
  let tab = solo || MINE;
  if (!solo) try { tab = localStorage.getItem(KEY) || MINE; } catch {}

  const ids = () => [MINE, ...chats.map((c) => c.id)];
  const shown = () => groups.find((g) => g.id === tab)?.chats ?? (ids().includes(tab) ? [tab] : [MINE]);
  const labelOf = (id) => (id === MINE ? 'My chat' : (chats.find((c) => c.id === id)?.label ?? ''));
  const colorOf = (id) => COLORS[Math.max(0, chats.findIndex((c) => c.id === id)) % COLORS.length];

  function el(tag, props = {}, ...kids) {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids);
    return n;
  }
  function button(key, textContent, title, onclick, className = '') {
    const b = el('button', { type: 'button', textContent, title, onclick, className });
    b.dataset.key = key;
    return b;
  }

  // ---------- what the list shows ----------
  const select = (id) => (id === MINE ? ':not([data-chat])' : `[data-chat="${id}"]`);
  function showRows() {
    const on = shown();
    const hide = ids().filter((id) => !on.includes(id)).map((id) => `#chat > ${select(id)}`);
    // Twitch Shared Chat sends one message to both channels: show the original, not its copy.
    for (const id of on) hide.push(`#chat > [data-copy-of="${id}"]`);
    // A style rule per chat, so a thousand rows change tab at once.
    css.textContent = `${hide.join(',')}{display:none!important}${chats.map((c) => `[data-chat="${c.id}"]{--chat:${colorOf(c.id)}}`).join('')}`;
    list.classList.toggle('combined', on.length > 1);
  }

  /** Switching keeps you at the newest message. */
  function changeView() {
    chatPace.flush();
    if (!solo) try { localStorage.setItem(KEY, tab); } catch {}
    for (const id of shown()) unread.delete(id);
    showRows();
    render();
    fitNames(); // app.js: names in a hidden tab couldn't be measured
    list.scrollTop = list.scrollHeight;
    stickToBottom = true;
    resume.hidden = true;
  }
  const open = (id) => { tab = id; changeView(); };

  function render() {
    if (solo) document.title = groups.find((g) => g.id === tab)?.label ?? labelOf(shown()[0]);
    bar.hidden = !chats.length;
    main.classList.toggle('has-chats', chats.length > 0);
    const focused = bar.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    const on = shown();
    const tabButton = (id, title) => {
      const b = button(id, '', title, () => open(id), 'chat-tab');
      b.setAttribute('aria-pressed', String(id === tab || (id === MINE && on.length === 1 && on[0] === MINE)));
      return b;
    };
    const mine = tabButton(MINE, 'Your own chat');
    mine.append('My chat', ...count(MINE));
    const theirs = chats.map((chat) => {
      const b = tabButton(chat.id, stateText(chat) || chat.label);
      b.append(platformBadge(chat.platform), el('span', { className: 'chat-name', textContent: chat.label }), ...count(chat.id));
      b.classList.toggle('waiting', chat.state !== 'connected');
      const title = `Close ${chat.label}’s chat`;
      const x = button(`close-${chat.id}`, '✕', title, () => post('remove', { id: chat.id }).catch(problem), 'chat-side');
      x.setAttribute('aria-label', title);
      const box = el('span', { className: 'chat-tab-box' }, b, x);
      box.dataset.chat = chat.id;
      return box;
    });
    const combined = groups.map((g) => {
      const b = tabButton(g.id, `Combined: ${g.chats.map(labelOf).join(', ')}`);
      b.append(el('span', { className: 'chat-dots', ariaHidden: 'true' }, ...g.chats.map((id) => {
        const dot = el('i');
        if (id !== MINE) dot.dataset.chat = id;
        return dot;
      })), el('span', { className: 'chat-name', textContent: g.label }));
      const edit = button(`edit-${g.id}`, '✎', `Change ${g.label}`, () => openCombine(g), 'chat-side');
      edit.setAttribute('aria-label', edit.title);
      return el('span', { className: 'chat-tab-box' }, b, edit);
    });
    bar.replaceChildren(mine, ...theirs, ...combined,
      button('combine', '+ Combine', 'Pick chats to read as one list', () => openCombine(null), 'chat-more'),
      button('window', '↗', 'Open this tab in its own window', () => window.open(`/?chat=${encodeURIComponent(tab)}`, `zzb-${tab}`, 'width=440,height=720')));
    if (focused) bar.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus();

    // Only one chat on screen, and it isn't connected or has nothing yet: say why it is empty.
    const only = on.length === 1 ? chats.find((c) => c.id === on[0]) : null;
    const text = only && (stateText(only) || (list.querySelector(`:scope > ${select(only.id)}`) ? '' : 'Nothing typed yet. New messages show here.'));
    note.hidden = !text;
    note.textContent = text ? `${only.label}: ${text}` : '';
    $('add-chat').disabled = chats.length >= max;
    $('add-chat').title = $('add-chat').disabled ? `${max} is the most chats at once` : 'Read someone else’s chat next to yours';
  }
  const stateText = (c) => (c.state === 'connected' ? '' : c.state === 'connecting' ? 'connecting…' : c.detail);
  const count = (id) => (unread.get(id) ? [el('small', { textContent: unread.get(id) > 99 ? '99+' : unread.get(id), title: 'New messages' })] : []);
  const problem = (e) => window.zzbModTools?.showProblem(e.message);

  // ---------- messages ----------
  const from = (id) => ({
    id,
    mark(row) {
      row.dataset.chat = id;
      row.querySelector('.head').insertBefore(el('span', { className: 'chat-tag', textContent: labelOf(id) }), row.querySelector('.head .src'));
    },
  });

  /** Marks every copy of a Shared Chat message except the original (or the first one, if its channel isn't open). */
  function noteSource(msg, id) {
    if (!msg.sourceId) return;
    const row = list.querySelector(`.msg[data-id="${CSS.escape(msg.id)}"]${select(id)}`);
    if (!row) return;
    row.dataset.source = msg.sourceId;
    const same = [...list.querySelectorAll(`.msg[data-source="${CSS.escape(msg.sourceId)}"]`)];
    const first = same.find((r) => r.dataset.id === msg.sourceId) ?? same[0];
    for (const r of same) {
      if (r === first) delete r.dataset.copyOf;
      else r.dataset.copyOf = first.dataset.chat ?? MINE;
    }
  }

  function hear(id, ev) {
    if (!chats.some((c) => c.id === id)) return;
    if (ev.type === 'moderation') return applyModeration(ev, id);
    if (list.querySelector(`.msg[data-id="${CSS.escape(ev.id)}"]${select(id)}`)) return; // sent again after a reconnect
    addMessage(ev, from(id));
    noteSource(ev, id);
    arrived(id, ev);
  }
  let waiting = 0;
  function arrived(id, ev) {
    if (ev.time < opened) return; // from before this page opened
    const hidden = !shown().includes(id);
    if (hidden) unread.set(id, (unread.get(id) ?? 0) + 1);
    if ((hidden && chats.length) || !note.hidden) waiting ||= setTimeout(() => { waiting = 0; render(); }, 250);
  }

  function apply(s) {
    chats = s.on ? s.chats : [];
    groups = s.on ? s.groups : [];
    max = s.max;
    const known = ids();
    for (const row of list.querySelectorAll(':scope > [data-chat]')) if (!known.includes(row.dataset.chat)) row.remove();
    if (!solo && !known.includes(tab) && !groups.some((g) => g.id === tab)) tab = MINE;
    const now = JSON.stringify([known, groups]);
    if (before === now) return render();
    before = now;
    changeView();
  }

  window.addEventListener('zzb-event', (e) => {
    const ev = e.detail;
    if (ev.type === 'other-chats') apply(ev);
    else if (ev.type === 'other-chat') hear(ev.chatId, ev.event);
    else if (ev.type === 'chat') { noteSource(ev, MINE); arrived(MINE, ev); }
  });

  // ---------- adding and combining ----------
  async function post(path, body) {
    const r = await fetch(`/api/chats/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'That did not work.');
    apply(data);
    return data;
  }
  /** A small form that stays open, saying why, when it can't be saved. */
  function formDialog(name, save) {
    const dlg = $(`${name}-dlg`);
    const form = $(`${name}-form`);
    const error = form.querySelector('.error');
    const tryIt = async (fn) => {
      try {
        const id = await fn();
        dlg.close();
        if (id) open(id);
      } catch (err) {
        error.textContent = err.message;
        error.hidden = false;
      }
    };
    form.addEventListener('submit', (e) => { e.preventDefault(); tryIt(() => save(form)); });
    $(`${name}-cancel`).onclick = () => dlg.close();
    return { form, tryIt, show() { form.reset(); error.hidden = true; dlg.showModal(); } };
  }

  const adding = formDialog('add-chat', async (f) => (await post('add', { channel: f.channel.value, platform: f.platform.value })).added);
  $('add-chat').onclick = () => adding.show();

  let editing = null;
  const combining = formDialog('combine', async (f) => {
    const picked = [...f.querySelectorAll('#combine-list input:checked')].map((i) => i.value);
    return (await post('group', { id: editing?.id, name: f.label.value, chats: picked })).saved;
  });
  function openCombine(group) {
    editing = group;
    combining.show();
    $('combine-title').textContent = group ? 'Change combined chat' : 'Combine chats';
    $('combine-delete').hidden = !group;
    combining.form.label.value = group?.name ?? '';
    $('combine-list').replaceChildren(...ids().map((id) =>
      el('label', { className: 'chk' }, el('input', { type: 'checkbox', value: id, checked: !!group?.chats.includes(id) }), ` ${labelOf(id)}`)));
  }
  $('combine-delete').onclick = () => combining.tryIt(async () => { await post('group/remove', { id: editing.id }); });
})();
