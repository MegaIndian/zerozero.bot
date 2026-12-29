// Moderation buttons on each chat message: Delete (Twitch), Time out and Ban, on
// Twitch and YouTube, so nobody has to open another tab to deal with a chatter.
// Hover a message (or tab to it) to see them. Not shown on the OBS overlay.
(() => {
  if (onStream) return; // app.js
  const chat = document.getElementById('chat');

  const TIMEOUTS = [
    [60, '1 min'],
    [600, '10 min'],
    [3600, '1 hour'],
    [86400, '24 hours'],
    [604800, '7 days'],
  ];
  const QUICK = 600; // the one-click timeout

  let state = { twitch: { signedIn: false, userId: null, hasScopes: false }, youtube: { signedIn: false } };
  const loadState = () =>
    fetch('/api/moderation').then((r) => r.json()).then((s) => { state = s; }).catch(() => {});
  loadState();
  window.addEventListener('zzb-event', (e) => {
    if (['auth', 'youtube-auth'].includes(e.detail.type)) loadState();
    // The user's messages just got greyed out: put the buttons away.
    if (e.detail.type === 'moderation' && current?.classList.contains('removed')) { closeMenus(); disarmBan(); detach(); }
  });

  // ---------- result line ----------
  const bar = document.createElement('div');
  bar.id = 'mod-result';
  bar.setAttribute('role', 'status');
  bar.hidden = true;
  document.getElementById('main').appendChild(bar);
  let barTimer;
  function showResult(text, { error = false, actions = [] } = {}) {
    clearTimeout(barTimer);
    bar.replaceChildren();
    bar.classList.toggle('error', error);
    const span = document.createElement('span');
    span.textContent = text;
    bar.appendChild(span);
    for (const [label, fn] of actions) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.onclick = fn;
      bar.appendChild(b);
    }
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'x';
    close.textContent = '✕';
    close.setAttribute('aria-label', 'Close');
    close.onclick = () => { bar.hidden = true; };
    bar.appendChild(close);
    bar.hidden = false;
    barTimer = setTimeout(() => { bar.hidden = true; }, error ? 15000 : 8000);
  }

  async function reconnectTwitch() {
    try {
      const r = await fetch('/api/twitch/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const s = await r.json();
      if (s.verificationUri) window.open(s.verificationUri, '_blank', 'noopener');
      showResult(s.userCode ? `Approve code ${s.userCode} on twitch.tv/activate, then try again.` : 'Finish the Twitch sign-in, then try again.');
    } catch (e) {
      showResult(e.message, { error: true });
    }
  }
  async function connectYouTube() {
    try {
      await fetch('/api/youtube/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      showResult('Finish the Google sign-in in your browser, then try again.');
    } catch (e) {
      showResult(e.message, { error: true });
    }
  }

  // ---------- actions ----------
  async function act(row, action, seconds) {
    const body = {
      platform: row.dataset.platform,
      action,
      userId: row.dataset.userId,
      user: row.dataset.user,
      messageId: row.dataset.id,
      seconds,
    };
    try {
      const r = await fetch('/api/moderation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || `Failed (${r.status})`);
      const undo = action === 'timeout' || action === 'ban'
        ? [['Undo', () => act(row, 'unban')]]
        : [];
      showResult(data.result, { actions: undo });
    } catch (e) {
      showProblem(e.message);
    }
  }
  /** An error, with the sign-in button when that is what's missing. */
  function showProblem(msg) {
    const actions = [];
    if (/Reconnect Twitch|Connect Twitch/.test(msg)) actions.push([state.twitch.signedIn ? 'Reconnect Twitch' : 'Connect Twitch', reconnectTwitch]);
    if (/Connect YouTube/.test(msg)) actions.push(['Connect YouTube', connectYouTube]);
    showResult(msg, { error: true, actions });
  }

  // ---------- the toolbar on hover ----------
  const tools = document.createElement('div');
  tools.id = 'mod-tools';
  tools.hidden = true;
  tools.innerHTML = `
    <button type="button" data-act="delete" title="Delete this message (Twitch)">Delete</button>
    <button type="button" data-act="quick" title="Time out for 10 minutes">Time out 10m</button>
    <button type="button" data-act="more" title="Other timeout lengths" aria-haspopup="menu" aria-expanded="false">▾</button>
    <button type="button" data-act="ban" class="ban" title="Ban (click twice)">Ban</button>
    <button type="button" data-act="own" title="Your buttons and notes" aria-label="Your buttons and notes" aria-haspopup="menu" aria-expanded="false">⋯</button>
    <span class="own-tools"></span>
    <div class="mod-menu" role="menu" hidden></div>`;
  const menu = tools.querySelector('.mod-menu');
  for (const [s, label] of TIMEOUTS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.dataset.seconds = String(s);
    b.textContent = `Time out ${label}`;
    menu.appendChild(b);
  }
  let current = null;
  // people.js puts your own buttons and Note in the strip.
  const strip = (window.zzbModTools = {
    own: tools.querySelector('.own-tools'),
    current: () => current,
    act, showResult, showProblem, noteOnly: (row) => noteOnly(row), place: () => place(),
    onAttach: () => {},
    notesOn: () => false,
  });
  let banArmed = null;

  // Someone already removed can only get a note. So can people in a friend's chat (chats.js):
  // Time out and Ban work on your own channel, not on theirs.
  const noteOnly = (row) => row.classList.contains('removed') || !!row.dataset.chat;
  const canModerate = (row) =>
    row &&
    ['twitch', 'youtube'].includes(row.dataset.platform) &&
    row.classList.contains('msg') &&
    (!noteOnly(row) || strip.notesOn()) &&
    row.dataset.userId &&
    !row.dataset.streamer &&
    !(row.dataset.platform === 'twitch' && row.dataset.userId === state.twitch.userId);

  function disarmBan() {
    clearTimeout(banArmed);
    banArmed = null;
    const b = tools.querySelector('[data-act="ban"]');
    b.textContent = 'Ban';
    b.classList.remove('confirming');
  }

  function closeMenus() {
    menu.hidden = true;
    strip.own.classList.remove('open');
    for (const b of tools.querySelectorAll('[aria-expanded]')) b.setAttribute('aria-expanded', 'false');
  }

  function attach(row) {
    if (row === current) return;
    disarmBan();
    closeMenus();
    current = row;
    // YouTube messages can't be deleted one at a time from here (see src/moderation.ts).
    const bare = noteOnly(row);
    for (const b of tools.querySelectorAll(':scope > button')) b.hidden = bare || (b.dataset.act === 'delete' && row.dataset.platform !== 'twitch');
    strip.onAttach(row);
    row.appendChild(tools);
    tools.hidden = false;
    place();
  }
  /** Buttons that don't fit on one line go in the ⋯ menu, so the strip never hides the messages above. */
  function place() {
    if (!current) return;
    tools.classList.remove('folded');
    const own = [...strip.own.children];
    tools.classList.toggle('folded', own.length > 1 && own.at(-1).offsetTop > tools.querySelector(':scope > button:not([hidden])').offsetTop);
    tools.classList.toggle('below', current.getBoundingClientRect().top - chat.getBoundingClientRect().top < tools.offsetHeight - 6);
  }
  function detach() {
    if (!menu.hidden || strip.own.classList.contains('open') || banArmed) return; // keep it while a choice is open
    tools.hidden = true;
    current = null;
  }

  chat.addEventListener('mouseover', (e) => {
    const row = e.target.closest('.msg');
    if (canModerate(row)) attach(row);
  });
  chat.addEventListener('mouseleave', () => detach());
  chat.addEventListener('focusin', (e) => {
    const row = e.target.closest('.msg');
    if (canModerate(row)) attach(row);
  });
  // Rows can be focused with Tab so the buttons work without a mouse.
  new MutationObserver((list) => {
    for (const m of list) for (const n of m.addedNodes) if (n.classList?.contains('msg')) n.tabIndex = 0;
  }).observe(chat, { childList: true });

  tools.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !current) return;
    e.stopPropagation();
    const row = current;
    if (strip.own.contains(b)) return closeMenus(); // people.js runs these
    if (b.dataset.seconds) {
      closeMenus();
      act(row, 'timeout', Number(b.dataset.seconds));
      return;
    }
    switch (b.dataset.act) {
      case 'delete':
        act(row, 'delete');
        break;
      case 'quick':
        act(row, 'timeout', QUICK);
        break;
      case 'more':
      case 'own': {
        const open = b.getAttribute('aria-expanded') !== 'true';
        closeMenus();
        if (!open) break;
        b.setAttribute('aria-expanded', 'true');
        const list = b.dataset.act === 'more' ? menu : strip.own;
        if (list === menu) menu.hidden = false;
        else list.classList.add('open');
        // On the newest messages there is no room below: open upwards.
        tools.classList.remove('up');
        tools.classList.toggle('up', list.getBoundingClientRect().bottom > chat.getBoundingClientRect().bottom);
        list.querySelector('button:not(:disabled)')?.focus();
        break;
      }
      case 'ban':
        if (!banArmed) {
          b.textContent = `Ban ${row.dataset.user}?`;
          b.classList.add('confirming');
          banArmed = setTimeout(disarmBan, 3000);
          return;
        }
        disarmBan();
        act(row, 'ban');
        break;
    }
  });
  document.addEventListener('click', (e) => {
    if (!tools.contains(e.target)) { closeMenus(); disarmBan(); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !tools.hidden) { closeMenus(); disarmBan(); }
  });
})();
