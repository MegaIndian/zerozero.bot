// Stream window: change the title (and Twitch category) and run polls on Twitch,
// YouTube or both. Builds its own sidebar button and window.
(() => {
  if (new URLSearchParams(location.search).has('overlay')) return;

  const post = async (path, body = {}) => {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong.');
    return data;
  };
  const get = (path) => fetch(path).then((r) => r.json());
  const el = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids.filter((k) => k != null));
    return n;
  };

  // ---------- sidebar button ----------
  const anchor = document.getElementById('open-predictions');
  const openBtn = el('button', { type: 'button', id: 'open-controls', className: anchor?.className ?? '' });
  if (anchor?.querySelector('.ico')) openBtn.append(el('span', { className: 'ico', textContent: '▶' }));
  openBtn.append('Stream', el('span', { id: 'poll-live', className: 'live-tag', textContent: 'POLL', hidden: true }));
  if (anchor) anchor.before(openBtn);
  else document.body.prepend(openBtn);

  // ---------- window ----------
  const dlg = el('dialog', { id: 'controls', className: 'wide' });
  dlg.setAttribute('aria-labelledby', 'ctl-title');
  dlg.innerHTML = `
    <div class="dlg-head"><h2 id="ctl-title">Stream</h2><button type="button" data-close aria-label="Close">✕</button></div>
    <div class="ctl-accounts" id="ctl-accounts"></div>
    <div class="cmd-tabs" role="tablist">
      <button type="button" role="tab" data-tab="title" class="active">Title</button>
      <button type="button" role="tab" data-tab="poll">Poll</button>
    </div>

    <section data-panel="title">
      <label class="inline"><input type="checkbox" id="ctl-link" disabled> Copy Twitch titles to my live YouTube video</label>
      <p class="hint">For this profile, including changes made on Twitch. Checks every 30 seconds while Zero Zero is open. Only the connected live video changes.</p>
      <p class="hint" role="status" id="ctl-link-status"></p>
      <fieldset class="ctl-targets" data-targets="title">
        <label class="inline"><input type="checkbox" value="twitch" checked> Twitch</label>
        <label class="inline"><input type="checkbox" value="youtube" checked> YouTube</label>
      </fieldset>
      <form id="ctl-title-form">
        <label>Stream title <span class="count" id="ctl-title-count"></span>
          <input name="title" autocomplete="off" required>
        </label>
        <label data-twitch-only>Twitch category <span class="hint-inline" id="ctl-cat-now"></span>
          <input name="category" placeholder="Search, e.g. Just Chatting" autocomplete="off">
        </label>
        <div class="ctl-cats" id="ctl-cats"></div>
        <p class="hint" id="ctl-now"></p>
        <div class="row"><button class="primary" id="ctl-title-save">Update title</button></div>
        <p class="hint" id="ctl-title-result"></p>
      </form>
    </section>

    <section data-panel="poll" hidden>
      <div id="ctl-poll-live"></div>
      <form id="ctl-poll-form">
        <fieldset class="ctl-targets" data-targets="poll">
          <label class="inline"><input type="checkbox" value="twitch" checked> Twitch</label>
          <label class="inline"><input type="checkbox" value="youtube" checked> YouTube</label>
        </fieldset>
        <label>Question <span class="count" id="ctl-q-count"></span>
          <input name="question" autocomplete="off" required>
        </label>
        <div id="ctl-options"></div>
        <button type="button" id="ctl-add-option">+ Add answer</button>
        <label>Poll time
          <select name="duration">
            <option value="15">15 seconds</option><option value="30">30 seconds</option>
            <option value="60" selected>1 minute</option><option value="120">2 minutes</option>
            <option value="300">5 minutes</option><option value="600">10 minutes</option>
            <option value="1800">30 minutes</option>
          </select>
        </label>
        <p class="hint" id="ctl-poll-rules"></p>
        <div class="row"><button class="primary" id="ctl-poll-start">Start poll</button></div>
      </form>
    </section>
    <p class="error" id="ctl-error" hidden></p>`;
  document.body.append(dlg);
  const $ = (sel) => dlg.querySelector(sel);

  let limits = null;
  let twitch = { signedIn: false, hasControlScopes: false };
  let twitchAuth = { status: 'signed-out' };
  let youtube = { status: 'unavailable' };
  let polls = { twitch: null, youtube: null };
  let categoryId = '';
  let tick;

  const showError = (msg) => { $('#ctl-error').hidden = !msg; $('#ctl-error').textContent = msg || ''; };
  const channels = document.getElementById('settings');
  const channelAccounts = document.getElementById('channel-accounts');
  const accountError = (message) => {
    if (!channels.open) return showError(message);
    const error = document.getElementById('channel-account-error');
    error.hidden = !message;
    error.textContent = message || '';
  };
  const targets = (which) => [...dlg.querySelectorAll(`[data-targets="${which}"] input:checked`)].map((i) => i.value);

  // ---------- accounts ----------
  function renderAccounts() {
    if (dlg.open) drawAccounts($('#ctl-accounts'));
    if (channels.open) drawAccounts(channelAccounts);
  }
  function drawAccounts(box) {
    const inChannels = box === channelAccounts;
    box.replaceChildren();
    // Twitch
    const tw = el('div', { className: 'ctl-acct twitch' }, el('b', { textContent: 'Twitch' }));
    tw.append(' · ' + (twitchAuth.status === 'pending' ? 'Waiting for approval' : twitchAuth.login || 'Signed out'), ' ',
      el('button', { type: 'button', textContent: 'Twitch permissions', onclick: () => window.openTwitchAccess?.() }));
    // YouTube
    const yt = el('div', { className: 'ctl-acct youtube' }, el('b', { textContent: 'YouTube' }));
    if (youtube.status === 'unavailable') {
      yt.append(' \u00b7 Sign-in is unavailable in this build. You can still read public chat.');
    } else if (youtube.status === 'pending') {
      yt.append(' · finish signing in in your browser ',
        el('a', { href: youtube.signInUrl, target: '_blank', rel: 'noopener', textContent: 'open sign-in' }), ' ',
        el('button', { type: 'button', textContent: 'Cancel', onclick: () => post('/api/youtube/cancel').catch(e => accountError(e.message)) }));
    } else if (youtube.status === 'signed-in') {
      yt.append(` · ${youtube.channel || 'connected'} `,
        el('button', { type: 'button', textContent: 'Disconnect', onclick: () => post('/api/youtube/logout').catch((e) => accountError(e.message)) }));
    } else {
      yt.append(' · not connected ', el('button', { type: 'button', textContent: 'Connect YouTube', onclick: () => post('/api/youtube/login').catch((e) => accountError(e.message)) }));
    }
    box.append(tw);
    if (twitchAuth.error) box.append(el('p', { className: 'error', textContent: twitchAuth.error }));
    box.append(yt);
    if (youtube.error) box.append(el('p', { className: 'error', textContent: youtube.error }));
  }

  // Channels works even when the optional Stream tools are disabled.
  let focusPlatform = '', accountRequest = 0;
  function focusAccount() {
    if (!focusPlatform || !channels.open) return;
    const row = channelAccounts.querySelector('.' + focusPlatform);
    if (!row) return;
    channelAccounts.dataset.platform = focusPlatform;
    row.tabIndex = -1;
    const auth = focusPlatform === 'twitch' ? twitchAuth : youtube;
    const action = auth.status === 'signed-out' || auth.status === 'pending';
    (action && row.querySelector('a, button') || row).focus();
    focusPlatform = '';
  }
  window.openChannelAccount = (platform) => {
    if (platform === 'twitch') return window.openTwitchAccess?.();
    if (!['twitch', 'youtube'].includes(platform)) return;
    focusPlatform = platform;
    if (channels.open) focusAccount();
    else openSettings();
  };
  async function loadAccounts() {
    const request = ++accountRequest;
    if (!channels.open) {
      focusPlatform = '';
      delete channelAccounts.dataset.platform;
      channelAccounts.replaceChildren();
      return;
    }
    accountError('');
    channelAccounts.textContent = 'Checking accounts\u2026';
    try {
      const [tw, yt] = await Promise.all([get('/api/twitch/auth'), get('/api/youtube/auth')]);
      if (request !== accountRequest || !channels.open) return;
      if (!tw.status || !yt.status) throw new Error();
      twitchAuth = tw;
      youtube = yt;
      drawAccounts(channelAccounts);
      focusAccount();
    } catch {
      if (request !== accountRequest || !channels.open) return;
      channelAccounts.replaceChildren();
      accountError('Could not check accounts. Reopen Channels to try again.');
    }
  }
  new MutationObserver(loadAccounts).observe(channels, { attributes: true, attributeFilter: ['open'] });
  if (channels.open) loadAccounts();

  // ---------- title ----------
  const link = $('#ctl-link');
  const linkStatus = $('#ctl-link-status');
  let profile;
  let linkTimer;
  let linkRequest = 0;
  async function refreshLink() {
    const request = ++linkRequest;
    try {
      const state = await get('/api/controls/title-link');
      if (request !== linkRequest) return;
      if (!state.profile || (profile && profile !== state.profile)) throw new Error('Reopen Stream in the active profile.');
      profile = state.profile;
      const changed = link.checked !== state.enabled;
      link.checked = state.enabled;
      if (changed) loadInfo();
      link.disabled = false;
      linkStatus.textContent = state.message;
      updateTitleCount();
    } catch (err) {
      if (request !== linkRequest) return;
      link.disabled = true;
      linkStatus.textContent = err.message;
    }
  }
  link.onchange = async () => {
    ++linkRequest;
    link.disabled = true;
    try {
      await post('/api/profiles/feature', { profile, feature: 'titleLink', on: link.checked });
    } catch (err) { showError(err.message); }
    await refreshLink();
  };
  dlg.addEventListener('close', () => {
    ++linkRequest;
    clearInterval(linkTimer);
  });

  function titleMax() {
    const t = targets('title');
    if (!limits) return 140;
    if (link.checked) return limits.youtubeTitleMax;
    return Math.min(...t.map((x) => (x === 'twitch' ? limits.twitchTitleMax : limits.youtubeTitleMax)), 140);
  }
  const updateTitleCount = () => {
    const f = $('#ctl-title-form');
    const max = titleMax();
    f.title.maxLength = max;
    $('#ctl-title-count').textContent = `${f.title.value.length}/${max}`;
    dlg.querySelector('[data-twitch-only]').hidden = !targets('title').includes('twitch');
  };

  let infoRequest = 0;
  async function loadInfo() {
    const request = ++infoRequest;
    const info = await get('/api/controls/info').catch(() => ({}));
    const f = $('#ctl-title-form');
    if (request !== infoRequest) return;
    const now = [];
    if (info.twitch?.title !== undefined) {
      now.push(`Twitch now: “${info.twitch.title}”`);
      $('#ctl-cat-now').textContent = info.twitch.categoryName ? `(now: ${info.twitch.categoryName})` : '';
      if (!f.title.value) f.title.value = info.twitch.title;
    } else if (info.twitch?.error) now.push(`Twitch: ${info.twitch.error}`);
    if (link.checked) now.push('Linked: Twitch edits also update the live YouTube video, even with YouTube unchecked.');
    else if (info.youtube?.title !== undefined) {
      now.push(`YouTube ${info.youtube.live ? 'live' : 'scheduled'}: “${info.youtube.title}”`);
      if (!f.title.value) f.title.value = info.youtube.title;
    } else if (info.youtube === null) now.push('YouTube: no live or scheduled stream');
    else if (info.youtube?.error) now.push(`YouTube: ${info.youtube.error}`);
    $('#ctl-now').textContent = now.join(' · ');
    updateTitleCount();
  }

  let catTimer;
  $('#ctl-title-form').category.addEventListener('input', (e) => {
    categoryId = '';
    clearTimeout(catTimer);
    const q = e.target.value;
    catTimer = setTimeout(async () => {
      const box = $('#ctl-cats');
      box.replaceChildren();
      if (!q.trim()) return;
      const { categories = [] } = await get(`/api/controls/categories?q=${encodeURIComponent(q)}`).catch(() => ({}));
      for (const c of categories) {
        box.append(el('button', {
          type: 'button', textContent: c.name,
          onclick: () => { categoryId = c.id; e.target.value = c.name; box.replaceChildren(); },
        }));
      }
    }, 250);
  });

  $('#ctl-title-form').title.addEventListener('input', updateTitleCount);
  dlg.querySelector('[data-targets="title"]').addEventListener('change', updateTitleCount);

  $('#ctl-title-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    const btn = $('#ctl-title-save');
    btn.disabled = true;
    $('#ctl-title-result').textContent = 'Updating…';
    try {
      const f = e.target;
      if (f.category.value.trim() && !categoryId) throw new Error('Pick the category from the list, or clear the box.');
      const { result } = await post('/api/controls/title', { profile, linked: link.checked, title: f.title.value, targets: targets('title'), twitchCategoryId: categoryId || undefined });
      $('#ctl-title-result').textContent = Object.entries(result).filter(([, v]) => v)
        .map(([k, v]) => `${k === 'twitch' ? 'Twitch' : 'YouTube'}: ${v}`).join(' · ');
      refreshLink();
      loadInfo();
    } catch (err) {
      $('#ctl-title-result').textContent = '';
      showError(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  // ---------- poll ----------
  function pollLimits() {
    const t = targets('poll');
    if (!limits || !t.length) return { questionMax: 60, optionMax: 25, maxOptions: 4 };
    const L = t.map((x) => limits.poll[x]);
    return {
      questionMax: Math.min(...L.map((l) => l.questionMax)),
      optionMax: Math.min(...L.map((l) => l.optionMax)),
      maxOptions: Math.min(...L.map((l) => l.maxOptions)),
    };
  }
  function addOption(value = '') {
    const box = $('#ctl-options');
    const L = pollLimits();
    if (box.children.length >= L.maxOptions) return;
    const i = box.children.length;
    const row = el('div', { className: 'outcome-row' });
    const input = el('input', { maxLength: L.optionMax, value, placeholder: i === 0 ? 'Yes' : i === 1 ? 'No' : `Answer ${i + 1}` });
    input.setAttribute('aria-label', `Answer ${i + 1}`);
    row.append(input);
    if (i >= 2) row.append(el('button', { type: 'button', textContent: '✕', onclick: () => { row.remove(); applyPollLimits(); } }));
    box.append(row);
    applyPollLimits();
  }
  function applyPollLimits() {
    const L = pollLimits();
    const f = $('#ctl-poll-form');
    f.question.maxLength = L.questionMax;
    $('#ctl-q-count').textContent = `${f.question.value.length}/${L.questionMax}`;
    for (const i of $('#ctl-options').querySelectorAll('input')) i.maxLength = L.optionMax;
    const n = $('#ctl-options').children.length;
    $('#ctl-add-option').hidden = n >= L.maxOptions;
    const both = targets('poll').length === 2;
    $('#ctl-poll-rules').textContent =
      `Up to ${L.maxOptions} answers, ${L.optionMax} characters each.` +
      (both ? ' On both, YouTube allows only 4 answers, so that is the limit.' : '') +
      (targets('poll').includes('youtube') ? ' YouTube polls need you live with chat on.' : '');
    if (n > L.maxOptions) [...$('#ctl-options').children].slice(L.maxOptions).forEach((r) => r.remove());
  }
  $('#ctl-add-option').onclick = () => addOption();
  $('#ctl-poll-form').question.addEventListener('input', applyPollLimits);
  dlg.querySelector('[data-targets="poll"]').addEventListener('change', applyPollLimits);

  $('#ctl-poll-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    const btn = $('#ctl-poll-start');
    btn.disabled = true;
    try {
      const f = e.target;
      const options = [...$('#ctl-options').querySelectorAll('input')].map((i) => i.value.trim() || i.placeholder);
      const r = await post('/api/controls/poll/start', { question: f.question.value, options, durationSeconds: Number(f.duration.value), targets: targets('poll') });
      polls = r.polls;
      if (r.polls.error) showError(r.polls.error);
      renderPolls();
    } catch (err) {
      showError(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  function pollCard(name, cls, p) {
    const card = el('div', { className: `ctl-poll ${cls}` });
    const left = Math.max(0, Math.round((p.endsAt - Date.now()) / 1000));
    const state = p.status === 'ACTIVE' ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} left` : 'Ended';
    card.append(el('div', { className: 'ctl-poll-head' }, el('b', { textContent: name }), el('span', { textContent: ` · ${p.question} · ${state}` })));
    const total = p.options.reduce((a, o) => a + (o.votes ?? 0), 0);
    for (const o of p.options) {
      const pct = total && o.votes != null ? Math.round((o.votes / total) * 100) : 0;
      const bar = el('div', { className: 'bar' },
        el('div', { className: 'bar-top' }, el('b', { textContent: o.title }),
          el('span', { textContent: o.votes == null ? (p.status === 'ACTIVE' ? 'results when it ends' : '—') : `${pct}% · ${o.votes} vote${o.votes === 1 ? '' : 's'}` })),
        el('div', { className: 'bar-track' }, el('div', { className: 'bar-fill', style: `width:${pct}%` })));
      card.append(bar);
    }
    if (p.error) card.append(el('p', { className: 'error', textContent: p.error }));
    return card;
  }

  function renderPolls() {
    const box = $('#ctl-poll-live');
    box.replaceChildren();
    const active = [polls.twitch, polls.youtube].some((p) => p?.status === 'ACTIVE');
    if (polls.twitch) box.append(pollCard('Twitch', 'twitch', polls.twitch));
    if (polls.youtube) box.append(pollCard('YouTube', 'youtube', polls.youtube));
    if (active) {
      const end = el('button', { type: 'button', className: 'danger', textContent: 'End poll now' });
      let armed = false;
      end.onclick = async () => {
        if (!armed) { armed = true; end.textContent = 'End it for everyone?'; end.classList.add('confirming'); setTimeout(() => { armed = false; end.textContent = 'End poll now'; end.classList.remove('confirming'); }, 4000); return; }
        end.disabled = true;
        try { polls = (await post('/api/controls/poll/end')).polls; renderPolls(); } catch (err) { showError(err.message); end.disabled = false; }
      };
      box.append(el('div', { className: 'row wrap' }, end));
    }
    $('#ctl-poll-form').hidden = active;
    document.getElementById('poll-live').hidden = !active;
    clearInterval(tick);
    if (active && dlg.open) tick = setInterval(renderPolls, 1000);
  }

  // ---------- open / tabs / live updates ----------
  dlg.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => {
    dlg.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('active', x === b));
    dlg.querySelectorAll('[data-panel]').forEach((p) => (p.hidden = p.dataset.panel !== b.dataset.tab));
  }));
  dlg.querySelector('[data-close]').onclick = () => { dlg.close(); clearInterval(tick); };

  async function refresh() {
    const s = await get('/api/controls').catch(() => null);
    if (!s) return;
    limits = s.limits;
    twitch = s.twitch;
    youtube = s.youtube;
    polls = s.polls;
    renderAccounts();
    updateTitleCount();
    applyPollLimits();
    renderPolls();
  }

  openBtn.onclick = async () => {
    showError('');
    if (!$('#ctl-options').children.length) { addOption('Yes'); addOption('No'); }
    dlg.showModal();
    link.disabled = true;
    profile = undefined;
    refreshLink();
    linkTimer = setInterval(() => { if (!link.disabled) refreshLink(); }, 5000);
    await refresh();
    loadInfo();
  };

  // Works with either event name the page uses.
  const onEvent = (e) => {
    const ev = e.detail;
    if (channels.open && (ev.type === 'auth' || ev.type === 'youtube-auth') && ev.status === 'signed-in') {
      const key = ev.type === 'auth' ? 'twitchChannel' : 'youtubeChannel';
      const field = channels.querySelector('[name="' + key + '"]');
      get('/api/settings').then(s => {
        if (!channels.open || !field || field.value || !s[key]) return;
        if (key === 'twitchChannel' && s.automaticTwitch) field.placeholder = 'Connected account: ' + s[key];
        else field.value = s[key];
      })
        .catch(() => accountError('Reopen Channels to check the connected channel.'));
    }
    if (ev.type === 'auth') {
      twitchAuth = ev;
      if (dlg.open) refresh();
      if (channels.open) drawAccounts(channelAccounts);
    }
    else if (ev.type === 'youtube-auth') { youtube = ev; renderAccounts(); }
    if (channels.open && (ev.type === 'auth' || ev.type === 'youtube-auth')) {
      ++accountRequest;
      accountError('');
      focusAccount();
    }
    if (ev.type === 'poll') { polls = ev; renderPolls(); }
  };
  window.addEventListener('zzb-event', onEvent);
})();
