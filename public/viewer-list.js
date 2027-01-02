// Only the main desk requests names. Collection runs independently on the server.
(() => {
  const params = new URLSearchParams(location.search);
  if (['overlay', 'chat', 'popout', 'game'].some(key => params.has(key))) return;
  const byId = id => document.getElementById(id);
  const open = byId('open-viewer-list'), dialog = byId('viewer-list');
  const now = byId('vl-now'), seen = byId('vl-seen'), status = byId('vl-status');
  const search = byId('vl-search'), summary = byId('vl-summary'), list = byId('vl-rows'), more = byId('vl-more');
  const all = byId('vl-all'), tools = byId('vl-tools'), sort = byId('vl-sort'), reload = byId('vl-refresh');
  const unassigned = byId('vl-unassigned');
  const concealed = () => document.body.classList.contains('ct-private');
  const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  const stamp = ms => new Date(ms).toDateString() === new Date().toDateString()
    ? clock.format(ms) : new Date(ms).toLocaleString();
  const pageSize = 100;
  let profile, timer, data, revision = 0, mode = 'now', limit = pageSize;

  const hideBots = byId('vl-hide-bots'), botLogins = byId('vl-bots');
  const defaults = 'nightbot, streamelements, streamlabs, moobot, fossabot, sery_bot, wizebot, botrix, soundalerts, mixitupbot';
  const storageKey = () => 'viewer-list:bots:' + profile;
  let bots = new Set();
  function indexBots() {
    bots = new Set(botLogins.value.toLowerCase().split(/[\s,]+/).map(login => login.replace(/^@/, '')).filter(Boolean));
  }
  function loadBots() {
    let saved;
    try { saved = JSON.parse(localStorage.getItem(storageKey())); } catch {}
    botLogins.value = typeof saved?.logins === 'string' ? saved.logins : defaults;
    hideBots.checked = saved?.hide === true;
    indexBots();
  }
  function saveBots() {
    indexBots();
    try {
      localStorage.setItem(storageKey(), JSON.stringify({ logins: botLogins.value, hide: hideBots.checked }));
    } catch {} // Keep the filter usable when local storage is disabled.
    select(mode);
  }
  const isBot = row => bots.has(row.login.toLowerCase());

  function compare(a, b) {
    const order = sort.value === 'messages' ? b.messages - a.messages
      : sort.value === 'first' ? a.first - b.first : sort.value === 'name' ? 0 : b.last - a.last;
    return order || a.name.localeCompare(b.name) || a.login.localeCompare(b.login);
  }

  function render() {
    const query = search.value.trim().toLowerCase().replace(/^@/, '');
    const ended = data?.status === 'ended';
    const history = mode === 'all';
    if (!history) {
      now.hidden = ended;
      seen.textContent = ended ? 'Seen last stream' : 'Seen this stream';
      if (ended) mode = 'seen';
    }
    all.setAttribute('aria-pressed', String(history));
    tools.hidden = !history;
    const available = data?.status === 'current';
    const rows = history ? data?.rows : mode === 'seen' ? data?.seen : available ? data.now : null;
    const results = rows?.filter(row => !query || row.login.toLowerCase().includes(query) ||
      row.name.toLowerCase().includes(query)) ?? [];
    const matches = hideBots.checked ? results.filter(row => !isBot(row)) : results;
    const hidden = results.length - matches.length;
    if (history) matches.sort(compare);
    now.setAttribute('aria-pressed', String(mode === 'now'));
    seen.setAttribute('aria-pressed', String(mode === 'seen'));
    more.hidden = matches.length <= limit;
    summary.textContent = !rows ? '' : !matches.length && query ? 'No matching accounts.'
      : history && unassigned.checked ? 'Unassigned accounts. Activity alone doesn’t confirm a chat visit.'
      : history ? 'Saved records for this channel and profile. Activity alone doesn’t confirm a chat visit.'
      : mode === 'seen' ? 'Accounts observed in chat messages or connection snapshots.'
      : 'Connected accounts in the latest Twitch snapshot.';
    if (matches.length) summary.textContent = (query || hidden ? matches.length + ' of ' : '') + rows.length + ' \u00b7 ' + summary.textContent;
    if (rows && !matches.length && !query) summary.textContent = history && unassigned.checked ? 'No unassigned records.'
      : history ? 'No saved accounts for this channel and profile.'
      : mode === 'seen'
      ? (ended ? 'No accounts observed last stream.' : 'No accounts observed this stream yet.') : 'No accounts in this snapshot.';
    if (hidden) {
      const note = hidden + (hidden === 1 ? ' bot hidden.' : ' bots hidden.');
      summary.textContent = matches.length ? summary.textContent + ' ' + note : note + ' Turn off Hide bots to show them.';
    }
    list.replaceChildren(...matches.slice(0, limit).map(row => {
      const item = document.createElement('li');
      const name = document.createElement('strong');
      name.textContent = row.name || row.login;
      item.append(name);
      if (isBot(row)) {
        const badge = document.createElement('span');
        badge.className = 'vl-bot';
        badge.textContent = 'Bot';
        item.append(badge);
      }
      if (row.login && row.name && row.name.toLowerCase() !== row.login.toLowerCase()) item.append(' @' + row.login);
      const activityOnly = history && !row.observed;
      if (history) {
        const source = document.createElement('span');
        source.className = 'vl-source';
        source.textContent = (activityOnly ? ' · Activity only' : ' · Observed in chat') + ' · ' + row.sources.join(', ');
        item.append(source);
      }
      const detail = document.createElement('small');
      const label = activityOnly ? 'activity' : 'seen';
      detail.textContent = 'First ' + label + ' ' + stamp(row.first) + ' · Last ' + label + ' ' + stamp(row.last) +
        (history || row.messages ? ' · ' + row.messages + (row.messages === 1 ? ' message' : ' messages') : ' · Snapshot only');
      item.append(detail);
      return item;
    }));
  }

  function select(next) {
    mode = next;
    limit = pageSize;
    list.scrollTop = 0;
    render();
  }
  function switchTab(next) {
    if (next !== 'all' && mode !== 'all') return select(next);
    clearTimeout(timer);
    if (next !== 'all') {
      if (unassigned.checked) search.value = '';
      unassigned.checked = false;
    }
    reload.disabled = next === 'all';
    data = null;
    select(next);
    status.dataset.state = 'loading';
    status.textContent = next === 'all' ? 'Reading saved history…' : 'Checking chat…';
    return refresh();
  }
  function clear() {
    byId('vl-bot-editor').open = false;
    revision++;
    clearTimeout(timer);
    data = null;
    unassigned.checked = false;
    sort.value = 'last';
    search.value = status.textContent = '';
    select('now');
  }
  function close() {
    clear();
    if (dialog.open) dialog.close();
  }
  async function refresh() {
    const id = ++revision;
    const valid = () => id === revision && dialog.open && !open.hidden && !concealed();
    if (!valid()) return;
    try {
      const history = mode === 'all';
      const legacy = history && unassigned.checked;
      const path = history ? '/api/viewer-list?all=1' + (legacy ? '&unassigned=1' : '') : '/api/viewer-list';
      const response = await fetch(path, {
        headers: { 'X-Desk-Profile': encodeURIComponent(profile) },
        cache: 'no-store', signal: AbortSignal.timeout(history ? 120000 : 8000),
      });
      if (!response.ok) throw new Error();
      const next = await response.json();
      if (!valid()) return;
      if (history) {
        data = next;
        reload.disabled = false;
        status.dataset.state = legacy || next.warning ? 'stale' : 'saved';
        const scope = legacy && 'Shared local Twitch history. Channel or profile unknown. May include other channels and overlap the channel list.';
        status.textContent = [scope, next.warning].filter(Boolean).join(' ');
        render();
        return;
      }
      if (data?.status === 'ended' && next.status !== 'ended') {
        mode = 'now';
        search.value = '';
        limit = pageSize;
      }
      data = next;
      status.dataset.state = data.status;
      status.textContent = [data.status === 'stale' ? 'Stale' : ['current','ended'].includes(data.status) ? '' : 'Connections unavailable',
        data.updated && 'Last snapshot ' + stamp(data.updated), data.reason].filter(Boolean).join(' · ');
      render();
    } catch {
      if (!valid()) return;
      data = null;
      reload.disabled = false;
      status.dataset.state = 'unavailable';
      status.textContent = mode === 'all' ? 'Could not load saved history. Try Refresh.' : 'Viewer list unavailable. Retrying…';
      render();
    }
    if (mode !== 'all') timer = setTimeout(refresh, 5000);
  }
  open.onclick = () => {
    if (!profile || open.hidden || concealed()) return;
    clear();
    dialog.showModal();
    status.dataset.state = 'loading';
    status.textContent = 'Checking chat…';
    return refresh();
  };
  byId('vl-close').onclick = close;
  dialog.onclose = () => { if (!dialog.open) clear(); };
  now.onclick = () => switchTab('now');
  seen.onclick = () => switchTab('seen');
  all.onclick = () => { if (mode !== 'all') return switchTab('all'); };
  reload.onclick = () => switchTab('all');
  unassigned.onchange = () => {
    search.value = '';
    return switchTab('all');
  };
  hideBots.onchange = botLogins.oninput = saveBots;
  byId('vl-reset-bots').onclick = () => {
    botLogins.value = defaults;
    saveBots();
  };
  sort.onchange = () => select(mode);
  search.oninput = () => select(mode);
  more.onclick = () => { limit += pageSize; render(); };

  window.addEventListener('zzb-event', ({ detail }) => {
    if (detail.type === 'history-changed') close();
    if (detail.type === 'profile') {
      open.hidden = !detail.features.some(f => f.id === 'viewerList' && f.on);
      if (profile !== detail.active || open.hidden) close();
      if (profile !== detail.active) {
        profile = detail.active;
        loadBots();
      }
    }
    if (dialog.open && (detail.type === 'auth' ||
        (mode !== 'all' && detail.type === 'status' && detail.platform === 'twitch' && detail.state !== 'connected'))) {
      clear();
      refresh();
    }
  });
  window.addEventListener('chat-concealed', close);
  window.addEventListener('chat-settings', close);
  window.addEventListener('zzb-disconnected', () => {
    profile = undefined;
    open.hidden = true;
    close();
  });
})();
