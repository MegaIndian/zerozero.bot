(() => {
  const settings = document.querySelector('#settings');
  const params = new URLSearchParams(location.search);
  if (!settings || ['overlay', 'popout', 'chat'].some(key => params.has(key))) return;
  const panel = document.createElement('details');
  panel.id = 'tip-feeds';
  panel.hidden = true;
  panel.innerHTML = `
    <summary>Tips and merch</summary>
    <p class="hint">Each connection saves immediately in this profile’s protected storage and reconnects on startup.
      In Automations, use an External event with one of the names below.</p>
    <div data-source="streamelements">
      <label>StreamElements channel JWT · tips:read and activities:read
        <input type="password" autocomplete="new-password" maxlength="8192" spellcheck="false">
      </label>
      <p class="hint"><code>streamelements.tip</code> · <code>streamelements.merch</code></p>
    </div>
    <div data-source="streamlabs">
      <label>Streamlabs Socket API token
        <input type="password" autocomplete="new-password" maxlength="8192" spellcheck="false">
      </label>
      <p class="hint"><code>streamlabs.tip</code></p>
    </div>
    <label><input type="checkbox"> Allow local Streamlabs merch events this session</label>
    <p class="hint"><code>streamlabs.merch</code> requires a separate local sender. Only enable this if you trust other apps on this computer. Switching profiles or restarting turns it off.</p>
    <details><summary>Local sender format</summary>
      <p class="hint">POST JSON to this bot’s <code>/api/tip-feeds</code>. Replace the sample alias and use a fresh opaque ID for each event. Leave out payment and address details.</p>
      <code data-sample></code>
    </details>
    <p role="alert"></p>`;
  settings.append(panel);
  const bridge = panel.querySelector('[type=checkbox]');
  const note = panel.querySelector('[role=alert]');
  const sections = [...panel.querySelectorAll('[data-source]')];
  let profile, generation = 0, timer, busy = false;
  for (const section of sections) {
    const input = section.querySelector('input');
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = '<button type="button" data-action="connect">Connect</button>' +
      '<button type="button" data-action="restore" hidden>Reconnect</button>' +
      '<button type="button" data-action="forget" hidden>Forget token</button><span class="hint" role="status"></span>';
    section.append(row);
    row.onclick = ({ target }) => {
      const action = target.dataset.action;
      if (!action || busy) return;
      const token = action === 'connect' ? input.value.trim() : undefined;
      input.value = '';
      request({ action, provider: section.dataset.source, token });
    };
  }
  const visible = () => settings.open && panel.open && !panel.hidden && !document.hidden;
  function lock(value) {
    busy = value;
    for (const el of panel.querySelectorAll('button, [type=checkbox]')) el.disabled = value;
  }
  async function request(body = { action: 'status' }) {
    if (busy || !visible()) return;
    clearTimeout(timer);
    const current = generation;
    lock(true);
    if (body.action !== 'status') note.textContent = '';
    try {
      const response = await fetch('/api/tip-feeds', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, profile }) });
      const state = await response.json();
      if (current !== generation) return;
      if (!response.ok) {
        note.textContent = state.error || 'Could not update tip feeds.';
        return;
      }
      bridge.checked = state.forward;
      for (const section of sections) {
        const info = state[section.dataset.source];
        section.querySelector('[role=status]').textContent = info.detail + ' · ' + info.count + ' events';
        for (const button of section.querySelectorAll('[data-action=forget],[data-action=restore]')) button.hidden = !info.saved;
      }
    } catch {
      if (current === generation) note.textContent = 'Could not reach the local bot.';
    } finally {
      if (current === generation) {
        lock(false);
        if (visible()) timer = setTimeout(() => request(), 5000);
      }
    }
  }
  function reset() {
    generation++;
    clearTimeout(timer);
    panel.open = false;
    for (const input of panel.querySelectorAll('[type=password]')) input.value = '';
    for (const status of panel.querySelectorAll('[role=status]')) status.textContent = '';
    bridge.checked = false;
    note.textContent = '';
    lock(false);
  }
  function configure(state) {
    const enabled = ['tipFeeds', 'automations'].every(id => state.features.some(f => f.id === id && f.on));
    if (profile !== state.active || !enabled) reset();
    profile = state.active;
    panel.querySelector('[data-sample]').textContent = JSON.stringify({ profile, action: 'forward', provider: 'streamlabs', kind: 'merch', id: 'event-1', user: 'Alias' });
    panel.hidden = !enabled;
  }
  bridge.onchange = () => request({ action: 'bridge', on: bridge.checked });
  panel.ontoggle = () => panel.open ? request() : reset();
  settings.addEventListener('close', reset);
  window.addEventListener('chat-concealed', reset);
  window.addEventListener('zzb-disconnected', reset);
  window.addEventListener('zzb-event', ({ detail }) => { if (detail.type === 'profile') configure(detail); });
  document.addEventListener('visibilitychange', () => { if (visible()) request(); });
  fetch('/api/profiles').then(r => r.json()).then(state => { if (!profile) configure(state); }).catch(() => {});
})();
