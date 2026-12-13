// Other people's chats: a tab for each friend's chat next to yours, and Combine to read
// several as one list. The messages sit in the same #chat list as yours, marked with
// data-chat; a tab only changes which ones are shown. Read-only, and never on the overlay.
(() => {
  if (new URLSearchParams(location.search).has('overlay')) return;
  const MINE = 'mine';
  const KEY = 'zzb-chats';
  const COLORS = ['light-dark(#0f766e, #2dd4bf)', 'light-dark(#be185d, #f472b6)', 'light-dark(#a16207, #facc15)', 'light-dark(#1d4ed8, #7cb2ff)', 'light-dark(#7e22ce, #c99bff)', 'light-dark(#c2410c, #fb923c)'];

  const $ = (id) => document.getElementById(id);
  const list = $('chat');
  const bar = $('chats');
  const main = $('main');
  const css = document.head.appendChild(document.createElement('style'));
  const note = document.createElement('p');
  note.id = 'chats-note';
  note.hidden = true;
  bar.after(note);

  let chats = []; // [{ id, platform, label, state, detail }]
  let max = 0;
  let loaded = false;
  const opened = Date.now();
  const unread = new Map();
  const slots = new Map(); // chat id -> colour, kept while the window is open
  // Saved per browser, so two windows can each show a different chat.
  const view = { combine: false, tab: MINE, off: [] };
  try { Object.assign(view, JSON.parse(localStorage.getItem(KEY)) ?? {}); } catch {}
  const saveView = () => { try { localStorage.setItem(KEY, JSON.stringify(view)); } catch {} };

  const ids = () => [MINE, ...chats.map((c) => c.id)];
  const shown = () => (view.combine && chats.length ? ids().filter((id) => !view.off.includes(id)) : [view.tab]);
  const labelOf = (id) => chats.find((c) => c.id === id)?.label ?? '';
  const colorOf = (id) => {
    if (!slots.has(id)) {
      const used = new Set(chats.map((c) => slots.get(c.id)));
      slots.set(id, COLORS.find((c) => !used.has(c)) ?? COLORS[0]);
    }
    return slots.get(id);
  };

  function el(tag, props = {}, ...kids) {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids);
    return n;
  }

  // ---------- what the list shows ----------
  const select = (id) => (id === MINE ? ':not([data-chat])' : `[data-chat="${id}"]`);
  function showRows() {
    const on = new Set(shown());
    const hide = ids().filter((id) => !on.has(id)).map((id) => `#chat > ${select(id)}`);
    // Twitch Shared Chat sends one message to both channels: show the original, not its copy.
    for (const id of on) hide.push(`#chat > [data-copy-of="${id}"]`);
    css.textContent = `${hide.join(',')}{display:none!important}`;
    list.classList.toggle('combined', on.size > 1);
  }

  /** Switching keeps you at the newest message. */
  function changeView() {
    if (view.combine && !shown().length) view.off = [];
    saveView();
    for (const id of shown()) unread.delete(id);
    showRows();
    render();
    fitNames(); // app.js: names in a hidden tab couldn't be measured
    list.scrollTop = list.scrollHeight;
    stickToBottom = true;
    resume.hidden = true;
  }

  function render() {
    bar.hidden = !chats.length;
    main.classList.toggle('has-chats', chats.length > 0);
    const on = new Set(shown());
    const focused = bar.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    const tabs = ids().map((id) => {
      const chat = chats.find((c) => c.id === id);
      const tab = el('button', { type: 'button', className: 'chat-tab' });
      tab.dataset.key = id;
      tab.setAttribute('aria-pressed', String(on.has(id)));
      if (chat) {
        tab.style.setProperty('--chat', colorOf(id));
        tab.append(platformBadge(chat.platform), el('span', { className: 'chat-name', textContent: chat.label }));
        tab.title = stateText(chat) || chat.label;
        if (chat.state !== 'connected') tab.classList.add('waiting');
      } else tab.append('My chat');
      if (unread.get(id)) tab.append(el('small', { textContent: unread.get(id) > 99 ? '99+' : unread.get(id), title: 'New messages' }));
      tab.onclick = () => {
        if (!view.combine) view.tab = id;
        else if (!on.has(id)) view.off = view.off.filter((x) => x !== id);
        else if (on.size > 1) view.off = [...view.off, id];
        changeView();
      };
      if (!chat) return tab;
      const close = el('button', { type: 'button', className: 'chat-close', textContent: '✕', title: `Close ${chat.label}’s chat` });
      close.dataset.key = `close-${id}`;
      close.setAttribute('aria-label', close.title);
      close.onclick = () => post('remove', { id }).catch((e) => window.zzbModTools?.showProblem(e.message));
      return el('span', { className: 'chat-tab-box' }, tab, close);
    });
    const combine = el('button', { type: 'button', className: 'chat-combine', textContent: 'Combine', title: 'Show the chats as one list. Click a name to leave it out.' });
    combine.dataset.key = 'combine';
    combine.setAttribute('aria-pressed', String(view.combine));
    combine.onclick = () => {
      view.combine = !view.combine;
      view.off = [];
      changeView();
    };
    bar.replaceChildren(...tabs, combine);
    if (focused) bar.querySelector(`[data-key="${focused}"]`)?.focus();

    // Only one chat on screen, and it isn't connected or has nothing yet: say why it is empty.
    const only = on.size === 1 ? chats.find((c) => on.has(c.id)) : null;
    const text = only && (stateText(only) || (list.querySelector(`:scope > ${select(only.id)}`) ? '' : 'Nothing typed yet. New messages show here.'));
    note.hidden = !text;
    note.textContent = text ? `${only.label}: ${text}` : '';
    $('add-chat').disabled = chats.length >= max;
  }
  const stateText = (c) => (c.state === 'connected' ? '' : c.state === 'connecting' ? 'connecting…' : c.detail);

  // ---------- messages ----------
  const from = (id) => ({
    id,
    mark(row) {
      row.dataset.chat = id;
      const tag = el('span', { className: 'chat-tag', textContent: labelOf(id) });
      tag.style.setProperty('--chat', colorOf(id));
      row.querySelector('.head').insertBefore(tag, row.querySelector('.head .src'));
    },
  });

  /** Marks every copy of a Shared Chat message except the original (or the first one, if its channel isn't open). */
  function linkCopies(msg) {
    const same = [...list.querySelectorAll(`.msg[data-source="${CSS.escape(msg.sourceId)}"]`)];
    const first = same.find((r) => r.dataset.id === msg.sourceId) ?? same[0];
    for (const r of same) {
      if (r === first) delete r.dataset.copyOf;
      else r.dataset.copyOf = first.dataset.chat ?? MINE;
    }
  }
  function noteSource(msg, id) {
    if (!msg.sourceId) return;
    const row = list.querySelector(`.msg[data-id="${CSS.escape(msg.id)}"]${select(id)}`);
    if (!row) return;
    row.dataset.source = msg.sourceId;
    linkCopies(msg);
  }

  function hear(id, ev) {
    if (!chats.some((c) => c.id === id)) return;
    if (ev.type === 'moderation') return applyModeration(ev, id);
    if (list.querySelector(`.msg[data-id="${CSS.escape(ev.id)}"]${select(id)}`)) return; // sent again after a reconnect
    addMessage(ev, from(id));
    noteSource(ev, id);
    count(id, ev);
  }
  let waiting = 0;
  function count(id, ev) {
    if (ev.time < opened) return; // from before this page opened
    const hidden = !shown().includes(id);
    if (hidden) unread.set(id, (unread.get(id) ?? 0) + 1);
    if ((hidden && chats.length) || !note.hidden) waiting ||= setTimeout(() => { waiting = 0; render(); }, 250);
  }

  function apply(s) {
    const before = chats.map((c) => c.id).join();
    chats = s.on ? s.chats : [];
    max = s.max;
    for (const row of list.querySelectorAll(':scope > [data-chat]')) if (!chats.some((c) => c.id === row.dataset.chat)) row.remove();
    const known = ids();
    if (!known.includes(view.tab)) view.tab = MINE;
    view.off = view.off.filter((id) => known.includes(id));
    if (!loaded || before !== chats.map((c) => c.id).join()) {
      loaded = true;
      changeView();
    } else render();
  }

  window.addEventListener('zzb-event', (e) => {
    const ev = e.detail;
    if (ev.type === 'other-chats') apply(ev);
    else if (ev.type === 'other-chat') hear(ev.chatId, ev.event);
    else if (ev.type === 'chat') { noteSource(ev, MINE); count(MINE, ev); }
  });

  // ---------- adding one ----------
  async function post(path, body) {
    const r = await fetch(`/api/chats/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'That did not work.');
    return data;
  }
  const dlg = $('add-chat-dlg');
  const form = $('add-chat-form');
  const problem = form.querySelector('.error');
  $('add-chat').onclick = () => {
    form.reset();
    problem.hidden = true;
    dlg.showModal();
  };
  $('add-chat-cancel').onclick = () => dlg.close();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const done = await post('add', { channel: form.channel.value, platform: form.platform.value });
      dlg.close();
      view.tab = done.added; // combined: it is already in the list
      apply(done);
      changeView();
    } catch (err) {
      problem.textContent = err.message;
      problem.hidden = false;
    }
  });
})();
