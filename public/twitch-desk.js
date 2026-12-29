// The full desktop is the only consumer. Do not show held text or whispers
// in overlays, pop-outs, the ordinary event feed or automatically on startup.
(() => {
  const params = new URLSearchParams(location.search);
  if (['overlay', 'chat', 'popout'].some(key => params.has(key))) return;
  const element = (tag, text) => Object.assign(document.createElement(tag), { textContent: text || '' });
  const open = element('button', 'Twitch desk');
  open.id = 'open-twitch-desk';
  open.className = 'nav-item';
  open.hidden = true;
  open.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h18v13H10l-5 4v-4H3z M9 9v4m6-4v4"/></svg>Twitch desk';
  document.getElementById('open-moderation').after(open);
  const dialog = element('dialog');
  dialog.id = 'twitch-desk';
  dialog.className = 'wide';
  dialog.setAttribute('aria-labelledby', 'td-title');
  dialog.innerHTML = `<div class="dlg-head"><h2 id="td-title">Twitch desk</h2><button data-close aria-label="Close">Close</button></div>
    <p id="td-account"></p>
    <div class="td-tabs" role="group" aria-label="Twitch desk">
      <button data-tab="modes">Chat modes</button><button data-tab="queue">AutoMod</button>
      <button data-tab="whispers">Whispers</button><button data-tab="clipStatus">Clips</button><button data-tab="access">Access</button>
    </div>
    <p id="td-note" role="status"></p>
    <section id="td-list"></section>
    <section id="td-access" hidden>
      <h3>Connect your Twitch account</h3>
      <p>Use the broadcaster or a moderator account. Twitch will ask to change chat settings and review held messages.</p>
      <label><input id="td-whispers" type="checkbox"> Also read incoming whispers on this account</label>
      <label><input id="td-clips" type="checkbox"> Also allow creating public Twitch clips</label>
      <p>Only new messages are available. The desk holds up to 100 per inbox in memory until you switch profiles or reconnect. Whispers never go to overlays, chat history or AI.</p>
      <button id="td-connect" class="primary">Connect Twitch</button>
      <p id="td-code" hidden>Approve <strong></strong> at <a href="https://www.twitch.tv/activate" rel="noopener noreferrer" target="_blank">twitch.tv/activate</a>.</p>
    </section>
    <div class="td-actions"><button id="td-refresh">Refresh</button>
      <button id="td-clear" hidden>Clear local inbox</button></div>`;
  document.body.append(dialog);
  const find = selector => dialog.querySelector(selector);
  const tabs = [...dialog.querySelectorAll('[data-tab]')];
  const note = find('#td-note'), list = find('#td-list'), connect = find('#td-connect');
  const modeNames = { slow_mode: 'Slow mode', subscriber_mode: 'Subscribers only', follower_mode: 'Followers only',
    unique_chat_mode: 'Unique messages', emote_mode: 'Emotes only' };
  let profile, tab, session, timer, generation = 0, fingerprint = '';
  const concealed = () => document.body.classList.contains('ct-private');
  const valid = id => generation === id && dialog.open && !concealed() && !open.hidden;
  const reset = () => {
    generation++;
    clearTimeout(timer);
    fingerprint = '';
    list.replaceChildren();
    find('#td-code').hidden = true;
    find('#td-code strong').textContent = '';
    find('#td-clear').hidden = true;
    note.textContent = '';
    connect.disabled = false;
  };
  function hide() {
    reset();
    if (dialog.open) dialog.close();
  }
  async function request(action, fields = {}) {
    const response = await fetch('/api/twitch/desk', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile, session, action, ...fields }), signal: AbortSignal.timeout(15000) });
    const data = await response.json();
    if (!response.ok || data.error) throw new Error(data.error || 'Twitch did not confirm the request.');
    return data;
  }
  function modes(values) {
    for (const { mode, enabled, duration } of values) {
      const row = element('article'), label = element('label', modeNames[mode]);
      const toggle = element('input');
      toggle.type = 'checkbox';
      toggle.checked = enabled;
      label.prepend(toggle);
      row.append(label);
      let input;
      if (duration !== undefined) {
        const slow = mode === 'slow_mode';
        const units = element('label', slow ? 'seconds' : 'minutes followed');
        input = element('input');
        Object.assign(input, { type: 'number', min: slow ? 3 : 0, max: slow ? 120 : 129600,
          value: duration, required: true, disabled: !enabled });
        toggle.onchange = () => { input.disabled = !toggle.checked; };
        units.prepend(input);
        row.append(units);
      }
      const apply = element('button', 'Apply');
      apply.onclick = () => {
        if (input && toggle.checked && !input.reportValidity()) return;
        run('change', { mode, enabled: toggle.checked, duration: input?.valueAsNumber });
      };
      row.append(apply);
      list.append(row);
    }
  }
  function messages(items) {
    find('#td-clear').hidden = tab !== 'whispers' || !items.length;
    if (!items.length) list.append(element('p', tab === 'queue' ? 'No messages waiting for review.' : 'No new whispers.'));
    for (const item of items) {
      const row = element('article');
      const time = new Date(item.time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      row.append(element('b', item.user), element('small', [item.reason, time].filter(Boolean).join(' · ')), element('p', item.text));
      if (tab === 'queue') for (const [label, decision] of [['Allow in chat', 'ALLOW'], ['Deny', 'DENY']]) {
        const button = element('button', label);
        button.onclick = () => run('decide', { id: item.id, decision });
        row.append(button);
      }
      list.append(row);
    }
  }
  function clips(data, channel) {
    if (data.state === 'pending') {
      note.textContent = 'Twitch is processing your clip. This can take a minute.';
      timer = setTimeout(() => run('clipStatus', {}, true), 5000);
      return;
    }
    note.textContent = data.state === 'failed' ? 'Twitch did not confirm the clip. Check your channel before trying again.' :
      'Capture a live moment. Twitch will publish the clip on #' + channel + '.';
    if (data.state === 'created') {
      const link = element('a', 'Open clip on Twitch ↗');
      link.href = 'https://clips.twitch.tv/' + encodeURIComponent(data.id);
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      const line = element('p');
      line.append(link);
      list.append(line);
    }
    const create = element('button', 'Create clip');
    create.onclick = () => {
      const confirm = element('button', 'Publish clip on #' + channel);
      const cancel = element('button', 'Cancel');
      confirm.onclick = () => run('clip', { confirmChannel: channel });
      cancel.onclick = () => select('clipStatus');
      list.replaceChildren(confirm, cancel);
    };
    list.append(create);
  }
  async function run(action, fields = {}, polling = false) {
    const id = ++generation;
    clearTimeout(timer);
    if (!valid(id)) return;
    if (!polling) {
      note.textContent = 'Contacting Twitch desk…';
      list.inert = true;
      connect.disabled = true;
    }
    try {
      if (action === 'connect') {
        const data = await request('connect', fields);
        if (!valid(id)) return;
        find('#td-code strong').textContent = data.code || '';
        find('#td-code').hidden = !data.code;
        note.textContent = data.code ? 'Waiting for Twitch approval.' : 'Try connecting again.';
        return;
      }
      const state = await request('status');
      if (!valid(id)) return;
      const changed = session && session !== state.session;
      session = state.session;
      find('#td-account').textContent = [state.channel ? '#' + state.channel : 'Set a Twitch channel in Channels',
        state.account ? 'Signed in as ' + state.account : 'Signed out'].join(' · ');
      if (changed) {
        select('access');
        return;
      }
      if (tab === 'access') {
        find('#td-whispers').checked = state.connection.whispers !== 'off';
        find('#td-clips').checked = state.canClip;
        note.textContent = 'AutoMod · ' + state.connection.review + '   /   Whispers · ' + state.connection.whispers;
        return;
      }
      const connection = tab === 'clipStatus' ? (state.canClip ? 'connected' : 'off') : tab === 'modes' ? (state.canManage ? 'connected' : 'off') :
        state.connection[tab === 'queue' ? 'review' : 'whispers'];
      if (!state.account || !state.channel || connection === 'off') {
        list.replaceChildren();
        note.textContent = state.channel ? 'Open Access to connect with the required permissions.' : 'Choose your channel first.';
        return;
      }
      if (connection !== 'connected' || !state.ready) {
        list.replaceChildren();
        fingerprint = '';
        note.textContent = connection === 'error' ? 'Twitch feed unavailable. Check permissions in Access.' : 'Waiting for the Twitch feed…';
        if (action === tab) timer = setTimeout(() => run(tab, {}, true), 3000);
        return;
      }
      const data = await request(action, fields);
      if (!valid(id)) return;
      if (tab === 'clipStatus') {
        list.replaceChildren();
        return clips(data, state.channel);
      }
      note.textContent = tab === 'modes' ? (action === 'change' ? 'Twitch confirmed the change.' : 'Apply changes one mode at a time.') :
        tab === 'queue' ? 'New holds only. Allow publishes the message in Twitch chat.' : 'Private · Incoming whispers only.';
      const next = JSON.stringify(data);
      if (!polling || fingerprint !== next) {
        fingerprint = next;
        list.replaceChildren();
        if (tab === 'modes') modes(data.modes);
        else messages(data.items);
      }
      if (tab !== 'modes') timer = setTimeout(() => run(tab, {}, true), 3000);
    } catch (error) {
      if (valid(id)) {
        list.replaceChildren();
        note.textContent = error.message + ' Refresh to check the latest state.';
      }
    } finally {
      if (id === generation) { list.inert = false; connect.disabled = false; }
    }
  }
  function select(next) {
    reset();
    tab = next;
    for (const button of tabs) button.setAttribute('aria-pressed', String(button.dataset.tab === tab));
    find('#td-access').hidden = tab !== 'access';
    find('.td-actions').hidden = tab === 'access';
    run(tab);
  }
  for (const button of tabs) button.onclick = () => select(button.dataset.tab);
  open.onclick = () => {
    if (concealed()) return;
    session = null;
    dialog.showModal();
    select('modes');
  };
  find('[data-close]').onclick = hide;
  dialog.onclose = reset;
  find('#td-refresh').onclick = () => select(tab);
  find('#td-clear').onclick = () => run('clear');
  connect.onclick = () => run('connect', { whispers: find('#td-whispers').checked, clips: find('#td-clips').checked });
  function configure(state) {
    if (profile !== state.active) hide();
    profile = state.active;
    open.hidden = !state.features.some(f => f.id === 'twitchDesk' && f.on);
    if (open.hidden) hide();
  }
  window.addEventListener('zzb-event', ({ detail }) => {
    if (detail.type === 'profile') configure(detail);
    if (detail.type === 'auth' && dialog.open && detail.status !== 'pending') {
      session = null;
      select('access');
      if (detail.error) note.textContent = detail.error;
    }
  });
  window.addEventListener('chat-concealed', hide);
  window.addEventListener('zzb-disconnected', hide);
  window.addEventListener('chat-settings', hide);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && dialog.open && (tab === 'whispers' || tab === 'queue' || tab === 'clipStatus')) hide();
  });
  fetch('/api/profiles').then(r => r.json()).then(state => { if (!profile) configure(state); }).catch(() => {});
})();
