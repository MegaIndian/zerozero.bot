// Moderation buttons on each chat message: Delete (Twitch), Time out and Ban, on
// Twitch and YouTube, so nobody has to open another tab to deal with a chatter.
// Hover a message (or tab to it) to see them. Not shown on the OBS overlay.
(() => {
  if (new URLSearchParams(location.search).has('overlay')) return;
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
    if (e.detail.type === 'moderation' && current?.classList.contains('removed')) { menu.hidden = true; disarmBan(); detach(); }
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
      const msg = e.message;
      const actions = [];
      if (/Reconnect Twitch|Connect Twitch/.test(msg)) actions.push([state.twitch.signedIn ? 'Reconnect Twitch' : 'Connect Twitch', reconnectTwitch]);
      if (/Connect YouTube/.test(msg)) actions.push(['Connect YouTube', connectYouTube]);
      showResult(msg, { error: true, actions });
    }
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
  let banArmed = null;

  const canModerate = (row) =>
    row &&
    row.classList.contains('msg') &&
    !row.classList.contains('removed') &&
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

  function attach(row) {
    if (row === current) return;
    disarmBan();
    menu.hidden = true;
    tools.querySelector('[data-act="more"]').setAttribute('aria-expanded', 'false');
    current = row;
    // YouTube messages can't be deleted one at a time from here (see src/moderation.ts).
    tools.querySelector('[data-act="delete"]').hidden = row.dataset.platform !== 'twitch';
    row.appendChild(tools);
    tools.hidden = false;
  }
  function detach() {
    if (!menu.hidden || banArmed) return; // keep it while a choice is open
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
    if (b.dataset.seconds) {
      menu.hidden = true;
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
        menu.hidden = !menu.hidden;
        b.setAttribute('aria-expanded', String(!menu.hidden));
        if (!menu.hidden) menu.querySelector('button').focus();
        break;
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
    if (!tools.contains(e.target)) { menu.hidden = true; disarmBan(); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !tools.hidden) { menu.hidden = true; disarmBan(); }
  });
})();
