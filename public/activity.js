// Activity window: who subbed, resubbed, gifted subs (and who got them, what tier),
// followed, raided, cheered, sent Super Chats, and who got banned or timed out.
// Builds its own sidebar button and window, like the other windows.
(() => {
  const params = new URLSearchParams(location.search);
  const overlay = params.has('overlay');
  // ?popout=activity: this window shows only the Activity panel, always open (popout.js).
  const poppedOut = !overlay && params.get('popout') === 'activity';
  const chat = document.getElementById('chat');

  const el = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids.filter((k) => k != null && k !== ''));
    return n;
  };
  const fmtTime = (t, withDay) =>
    new Date(t).toLocaleString([], withDay
      ? { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }
      : { hour: 'numeric', minute: '2-digit' });
  const fmtDuration = (s) => {
    if (!s) return '';
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.round(s / 60)} min`;
    if (s < 86400) return `${Math.round(s / 3600)} h`;
    return `${Math.round(s / 86400)} d`;
  };

  // What each kind is called, and which filter chip it belongs to.
  const KINDS = {
    sub: { label: 'Subscribed', yt: 'New member', group: 'subs', icon: '★' },
    resub: { label: 'Resubscribed', yt: 'Member milestone', group: 'subs', icon: '★' },
    gift: { label: 'Gifted a sub', yt: 'Gifted a membership', group: 'gifts', icon: '🎁' },
    'gift-bomb': { label: 'Gifted subs to the community', yt: 'Gifted memberships', group: 'gifts', icon: '🎁' },
    'gift-upgrade': { label: 'Continued a gifted sub', group: 'subs', icon: '★' },
    follow: { label: 'Followed', group: 'follows', icon: '♥' },
    ban: { label: 'Banned', yt: 'Removed by a mod', group: 'mod', icon: '⛔' },
    timeout: { label: 'Timed out', group: 'mod', icon: '⏱' },
    unban: { label: 'Unbanned', group: 'mod', icon: '↺' },
    raid: { label: 'Raided', group: 'money', icon: '⚑' },
    cheer: { label: 'Cheered', group: 'money', icon: '◆' },
    superchat: { label: 'Super Chat', group: 'money', icon: '$' },
    'ai-prediction': { label: 'AI prediction', group: 'ai', icon: '%' },
  };
  const GROUPS = [
    ['all', 'All'],
    ['subs', 'Subs'],
    ['gifts', 'Gifted'],
    ['follows', 'Follows'],
    ['mod', 'Bans & timeouts'],
    ['money', 'Raids, bits, Super Chats'],
    ['ai', 'AI predictions'],
  ];
  const kindLabel = (a) => (a.platform === 'youtube' && KINDS[a.kind]?.yt) || KINDS[a.kind]?.label || a.kind;

  function detailText(a, inTable) {
    const bits = [];
    if (a.kind === 'gift' && !inTable) bits.push(`to ${a.recipient || '?'}`);
    if (a.kind === 'gift-upgrade' && a.recipient) bits.push(`gift from ${a.recipient}`);
    if (a.kind === 'gift-bomb' && a.count) bits.push(`${a.count} ${a.platform === 'youtube' ? 'memberships' : 'subs'}`);
    if (a.kind === 'raid' && a.count != null) bits.push(`${a.count.toLocaleString()} viewers`);
    if (a.months) {
      const m = `${a.months} month${a.months === 1 ? '' : 's'}`;
      bits.push(a.kind === 'gift' ? m : `${m} total`);
    }
    if (a.amount) bits.push(a.amount);
    if (a.duration) bits.push(fmtDuration(a.duration));
    if (a.moderator) bits.push(`by ${a.moderator}`);
    if (a.reason) bits.push(`"${a.reason}"`);
    return bits.join(' · ');
  }

  // ---------- follows and bans also get a short line in chat (subs and cheers are already there) ----------
  function addChatLine(a) {
    if (!chat || !['follow', 'ban', 'timeout', 'unban'].includes(a.kind)) return;
    if (a.offStream && onStream) return; // a banned word in the name or reason
    const nearBottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 40;
    const row = el('div', { className: `act-line ${a.kind} ${a.platform}` },
      el('span', { className: 'time', textContent: fmtTime(a.time) }),
      el('span', { className: 'act-ico', textContent: KINDS[a.kind].icon }),
      el('b', { textContent: a.user }),
      ` ${kindLabel(a).toLowerCase()}`,
      detailText(a) ? el('span', { className: 'act-why', textContent: ` · ${detailText(a)}` }) : null,
    );
    row.dataset.id = a.id;
    chat.querySelector('.empty')?.remove();
    const old = chat.querySelector(`.act-line[data-id="${CSS.escape(a.id)}"]`);
    if (old) old.replaceWith(row);
    else chat.append(row);
    if (nearBottom || overlay) chat.scrollTop = chat.scrollHeight;
  }

  // ---------- window ----------
  let dlg, list, tiles, feedLine, countLine;
  let items = [];
  const filter = { group: 'all', days: '1', platform: '', q: '' };
  let unseen = 0;
  let feed = null;
  let twitchAuth = null;

  function buildWindow() {
    const css = el('link', { rel: 'stylesheet', href: '/activity.css' });
    document.head.append(css);

    const chatBtn = document.querySelector('#sidebar .nav-item.active') || document.getElementById('open-predictions');
    const openBtn = el('button', { type: 'button', id: 'open-activity', className: chatBtn?.className.replace(' active', '') ?? '' });
    openBtn.removeAttribute('aria-current');
    if (chatBtn?.querySelector('.ico')) openBtn.append(el('span', { className: 'ico', textContent: '★' }));
    openBtn.append('Activity', el('span', { id: 'activity-new', className: 'live-tag act-new', hidden: true }));
    if (chatBtn) chatBtn.after(openBtn);
    else document.body.prepend(openBtn);

    dlg = el('dialog', { id: 'activity', className: 'wide act-dlg' });
    dlg.setAttribute('aria-labelledby', 'act-title');
    dlg.innerHTML = `
      <div class="dlg-head"><h2 id="act-title">Activity</h2><button type="button" id="popout-activity" class="popout-btn" data-panel="activity" title="Open Activity in its own window, to move anywhere on your screens">↗ Pop out</button><button type="button" data-close aria-label="Close">✕</button></div>
      <div class="act-feed" id="act-feed"></div>
      <div class="act-chips" role="group" aria-label="Show"></div>
      <div class="act-controls">
        <label>When
          <select id="act-days">
            <option value="0.125">Last 3 hours</option>
            <option value="1" selected>Last 24 hours</option>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
            <option value="366">Last year</option>
          </select>
        </label>
        <label>Platform
          <select id="act-platform">
            <option value="">Both</option>
            <option value="twitch">Twitch</option>
            <option value="youtube">YouTube</option>
          </select>
        </label>
        <label>Name
          <input id="act-q" type="search" placeholder="viewer, gift receiver or mod" autocomplete="off">
        </label>
      </div>
      <div class="act-tiles" id="act-tiles"></div>
      <p class="hint" id="act-count"></p>
      <div class="act-scroll"><table class="act-table">
        <thead><tr><th>When</th><th></th><th>What</th><th>Who</th><th>Got it</th><th>Tier</th><th>Details</th></tr></thead>
        <tbody id="act-list"></tbody>
      </table></div>`;
    if (poppedOut) document.getElementById('main').append(dlg);
    else document.body.append(dlg);

    const chips = dlg.querySelector('.act-chips');
    for (const [key, label] of GROUPS) {
      const b = el('button', { type: 'button', textContent: label });
      b.dataset.group = key;
      if (key === filter.group) b.classList.add('active');
      b.addEventListener('click', () => {
        filter.group = key;
        for (const c of chips.children) c.classList.toggle('active', c === b);
        render();
      });
      chips.append(b);
    }
    list = dlg.querySelector('#act-list');
    tiles = dlg.querySelector('#act-tiles');
    feedLine = dlg.querySelector('#act-feed');
    countLine = dlg.querySelector('#act-count');

    dlg.querySelector('[data-close]').addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (e) => { if (e.target === dlg && !poppedOut) dlg.close(); });
    dlg.querySelector('#act-days').addEventListener('change', (e) => { filter.days = e.target.value; load(); });
    dlg.querySelector('#act-platform').addEventListener('change', (e) => { filter.platform = e.target.value; load(); });
    let typing;
    dlg.querySelector('#act-q').addEventListener('input', (e) => {
      clearTimeout(typing);
      typing = setTimeout(() => { filter.q = e.target.value.trim(); load(); }, 250);
    });
    const moderation = document.getElementById('open-moderation');
    function openActivity(moderating) {
      if (moderating) chips.querySelector('[data-group="mod"]').click();
      else if (filter.group === 'mod') chips.querySelector('[data-group="all"]').click();
      unseen = 0;
      updateBadge();
      load();
      if (!dlg.open) dlg.showModal();
    }
    moderation?.addEventListener('click', () => openActivity(true));
    openBtn.addEventListener('click', () => openActivity(false));
    dlg.querySelector('#popout-activity').addEventListener('click', () => {
      dlg.close();
      window.zzbPopout?.open('activity');
    });
    if (poppedOut) {
      dlg.show(); // not modal: it is the whole window
      load();
    }
  }

  async function load() {
    const p = new URLSearchParams({ days: filter.days });
    if (filter.platform) p.set('platform', filter.platform);
    if (filter.q) p.set('q', filter.q);
    try {
      const data = await fetch(`/api/activity?${p}`).then((r) => r.json());
      items = data.items || [];
      renderTiles(data.summary || {});
      if (data.feed) setFeed(data.feed);
      render();
    } catch {
      countLine.textContent = 'Could not load activity. Is the app running?';
    }
  }

  function renderTiles(s) {
    const t = [
      ['New subs', s.subs], ['Resubs', s.resubs], ['Gifted', s.gifted], ['Follows', s.follows],
      ['Bans', s.bans], ['Timeouts', s.timeouts], ['Raids', s.raids], ['Bits', s.bits], ['Super Chats', s.superchats],
    ];
    tiles.replaceChildren(...t.map(([label, n]) => el('div', { className: 'act-tile' }, el('span', { textContent: label }), el('b', { textContent: (n ?? 0).toLocaleString() }))));
  }

  const shown = (a) =>
    (filter.group === 'all' || KINDS[a.kind]?.group === filter.group) &&
    (!filter.platform || a.platform === filter.platform) &&
    (!filter.q || [a.user, a.recipient, a.moderator].some((n) => n?.toLowerCase().includes(filter.q.toLowerCase())));

  function row(a) {
    const multiDay = Number(filter.days) > 1;
    const tr = el('tr', { className: `${a.kind} ${a.platform}` },
      el('td', { className: 'when', textContent: fmtTime(a.time, multiDay), title: new Date(a.time).toLocaleString() }),
      el('td', {}, platformBadge(a.platform)),
      el('td', { className: 'what' }, el('span', { className: 'act-ico', textContent: KINDS[a.kind]?.icon ?? '' }), kindLabel(a)),
      el('td', { className: 'who', textContent: a.user }),
      el('td', { className: 'who', textContent: a.kind === 'gift' ? a.recipient || '' : '' }),
      el('td', { textContent: a.tier || '' }),
      el('td', { className: 'detail' },
        detailText(a, true),
        a.message ? el('div', { className: 'act-msg', textContent: a.message }) : null),
    );
    tr.dataset.id = a.id;
    return tr;
  }

  function render() {
    const rows = items.filter(shown);
    list.replaceChildren(...rows.slice(0, 1000).map(row));
    if (!rows.length) {
      list.append(el('tr', {}, el('td', { colSpan: 7, className: 'act-empty', textContent: 'Nothing yet for this choice. New events show up here as they happen.' })));
    }
    countLine.textContent = rows.length > 1000 ? `Showing the newest 1,000 of ${rows.length.toLocaleString()}.` : `${rows.length.toLocaleString()} event${rows.length === 1 ? '' : 's'}.`;
  }

  function setFeed(f) {
    feed = f;
    if (!feedLine) return;
    const parts = [];
    parts.push(el('span', { className: 'act-ok', textContent: 'Subs, gifts, tiers, raids, bits and bans: from chat, always on.' }));
    let msg = '';
    let action = null;
    if (f.status === 'connected') {
      msg = `Follows ${f.follows ? 'on' : 'off'} · who banned and why ${f.bans ? 'on' : 'off'}${f.detail.startsWith('partly') ? ` (${f.detail})` : ''}`;
    } else if (f.status === 'signed-out') {
      msg = 'Follows and who-banned-why need Twitch.';
      action = 'Connect Twitch';
    } else if (f.status === 'reconnect') {
      msg = 'Follows and who-banned-why need one more Twitch permission.';
      action = 'Reconnect Twitch';
    } else if (f.status === 'error') {
      msg = f.detail;
      action = 'Reconnect Twitch';
    } else {
      msg = f.detail;
    }
    const line = el('div', { className: `act-state ${f.status}` }, msg);
    if (action) {
      const b = el('button', { type: 'button', textContent: action });
      b.addEventListener('click', connectTwitch);
      line.append(' ', b);
    }
    parts.push(line);
    if (twitchAuth?.status === 'pending') {
      const a = el('a', { href: twitchAuth.verificationUri, target: '_blank', rel: 'noopener', textContent: 'twitch.tv/activate' });
      parts.push(el('div', { className: 'act-state' }, 'Open ', a, ' and approve code ', el('code', { textContent: twitchAuth.userCode })));
    }
    parts.push(el('div', { className: 'act-note', textContent: 'YouTube: new members, milestones, gifted memberships (who gave, who got) and Super Chats. YouTube does not show new subscribers or ban reasons in live chat.' }));
    feedLine.replaceChildren(...parts);
  }

  async function connectTwitch() {
    try {
      // A new sign-in replaces the old one once approved, with the new permissions.
      const res = await fetch('/api/twitch/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      twitchAuth = await res.json();
      if (twitchAuth.verificationUri) window.open(twitchAuth.verificationUri, '_blank', 'noopener');
      if (feed) setFeed(feed);
    } catch {
      /* the state line stays as it was */
    }
  }

  function updateBadge() {
    const b = document.getElementById('activity-new');
    if (!b) return;
    b.hidden = unseen === 0;
    b.textContent = unseen > 99 ? '99+' : String(unseen);
  }

  function onActivity(a) {
    addChatLine(a);
    if (overlay || !dlg) return;
    // Pass the same labels as the full Activity window, without moderation details.
    const kind = KINDS[a.kind];
    if (kind && !a.offStream && !a.fromBomb) {
      window.dispatchEvent(new CustomEvent('zzb-activity-preview', { detail: {
        id: a.id, time: a.time, user: a.user, label: kindLabel(a), icon: kind.icon, group: kind.group,
      } }));
    }
    const i = items.findIndex((x) => x.id === a.id);
    if (i >= 0) items[i] = a;
    else items.unshift(a);
    if (dlg.open) {
      render();
      load(); // refreshes the totals
    } else if (i < 0) {
      unseen++;
      updateBadge();
    }
  }

  if (!overlay) buildWindow();
  window.addEventListener('zzb-event', (e) => {
    const ev = e.detail;
    if (ev.type === 'activity') onActivity(ev);
    else if (ev.type === 'activity-feed' && !overlay) setFeed(ev);
    else if (ev.type === 'auth' && !overlay) {
      twitchAuth = ev;
      if (feed) setFeed(feed);
    }
  });
})();
