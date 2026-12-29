// Kick sign-in stays on the main desk. OBS and pop-outs keep their read-only feeds.
(() => {
  const params = new URLSearchParams(location.search);
  if (['overlay', 'chat', 'popout'].some(key => params.has(key))) return;
  const post = async fields => {
    const response = await fetch('/api/kick/tools', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fields), signal: AbortSignal.timeout(30000) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Kick could not confirm the request.');
    return data;
  };
  const create = (tag, text) => Object.assign(document.createElement(tag), { textContent: text || '' });
  const open = create('button');
  open.className = 'nav-item';
  open.id = 'open-kick-tools';
  open.hidden = true;
  open.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v13H9l-5 4z M9 7v7m6-7-5 4 5 3"/></svg>Kick desk';
  document.getElementById('open-moderation').after(open);
  const dialog = create('dialog');
  dialog.className = 'wide';
  dialog.id = 'kick-tools';
  dialog.setAttribute('aria-labelledby', 'kick-title');
  dialog.innerHTML = `<div class="dlg-head"><h2 id="kick-title">Kick desk</h2><button data-close aria-label="Close">Close</button></div>
    <strong id="kick-current"></strong>
    <p id="kick-note" role="status"></p>
    <div class="kick-actions">
      <button id="kick-refresh">Refresh</button><button id="kick-disconnect" hidden>Forget local connection</button>
    </div>
    <details id="kick-setup"><summary>Connect your own channel</summary>
      <p>Save your channel under Channels. Register a personal app in Kick developer settings using this exact redirect address.</p>
      <code id="kick-url"></code>
      <p>Use your developer app credentials here, never a Kick password. The account connection uses the same protected storage as Twitch. Leave both fields blank to reuse a saved app.</p>
      <label>Client ID<input id="kick-client" autocomplete="off" maxlength="512"></label>
      <label>Client secret<input id="kick-secret" type="password" autocomplete="new-password" maxlength="512"></label>
      <label><input id="kick-moderate" type="checkbox">Also request message deletion, timeouts and bans</label>
      <button id="kick-connect" class="primary">Prepare sign-in</button>
      <p><a id="kick-authorize" target="_blank" rel="noopener noreferrer" hidden>Continue on Kick ↗</a></p>
    </details>
    <section id="kick-review" hidden><h3>Moderate a recent message</h3>
      <label>Message<select id="kick-target"></select></label>
      <label>Action<select id="kick-choice">
        <option value="delete">Delete message</option><option value="timeout">Time out</option>
        <option value="ban">Ban</option><option value="unban">Unban or end timeout</option>
      </select></label>
      <label id="kick-duration" hidden>Minutes<input type="number" value="10" min="1" max="10080" required></label>
      <button id="kick-preview">Review action</button><div id="kick-confirm"></div>
    </section>`;
  document.body.append(dialog);
  const get = id => dialog.querySelector('#kick-' + id);
  const note = get('note'), target = get('target'), choice = get('choice'), minutes = get('duration').querySelector('input');
  const authorize = get('authorize'), confirm = get('confirm');
  const concealed = () => document.body.classList.contains('ct-private');
  let profile, state, generation = 0;
  function publish(next) {
    state = next;
    window.dispatchEvent(new CustomEvent('kick-account', { detail: next }));
  }
  function clear() {
    generation++;
    get('client').value = get('secret').value = '';
    authorize.removeAttribute('href');
    authorize.hidden = true;
    confirm.replaceChildren();
    target.replaceChildren();
    get('review').hidden = true;
    get('setup').open = false;
    dialog.inert = false;
  }
  function close() {
    clear();
    if (dialog.open) dialog.close();
  }
  function render() {
    get('current').textContent = state.connected ? 'Connected to #' + state.channel :
      state.channel ? 'Reading #' + state.channel : 'Choose a Kick channel first';
    note.textContent = state.connected ? 'Select Kick in the main chat composer to send. Advanced chat tools must be on.' :
      'Reading chat needs no login. To post or moderate, connect the owner account and refresh after authorization.';
    get('url').textContent = state.redirect;
    get('disconnect').hidden = !state.account;
    get('moderate').checked = state.moderate;
    get('setup').open = !state.connected;
    get('connect').disabled = !state.channel;
    get('review').hidden = !state.moderate;
    if (!state.moderate) return;
    const rows = document.querySelectorAll('#chat > .msg.kick[data-user-id]:not([data-chat],.removed,.banned-row,.ct-ignore,[data-streamer])');
    for (const row of Array.from(rows).reverse().slice(0, 100)) {
      const d = window.chatRowData?.get(row);
      if (!d || d.from || d.msg.hidden) continue;
      const message = d.msg.parts.map(p => p.text || p.alt).join('');
      const option = new Option(d.msg.user + ' · ' + message.slice(0, 100), d.msg.id);
      option.dataset.viewer = d.msg.user;
      target.add(option);
    }
    if (!target.length) target.add(new Option('Waiting for messages. Refresh to check again.', ''));
    get('preview').disabled = !target.value;
  }
  async function refresh() {
    clear();
    if (!profile || open.hidden) return;
    const id = generation;
    try {
      const next = await post({ action: 'status', profile });
      if (id !== generation) return;
      publish(next);
      if (dialog.open) render();
    } catch (e) {
      if (id === generation) { publish(null); note.textContent = e.message; }
    }
  }
  async function run(fields) {
    if (open.hidden || !dialog.open || !state || concealed() || dialog.inert) return;
    const id = ++generation;
    dialog.inert = true;
    note.textContent = 'Contacting Kick…';
    try {
      const data = await post({ profile, session: state.session, sender: state.account, destination: state.channel, ...fields });
      if (id !== generation) return;
      if (data.url) {
        authorize.href = data.url;
        authorize.hidden = false;
        note.textContent = 'Continue on Kick. Return here and refresh once Kick approves access.';
      } else if (data.disconnected) await refresh();
      else if (data.confirmed) {
        confirm.replaceChildren();
        note.textContent = 'Kick confirmed the action.';
        if (fields.action === 'delete') {
          const row = document.querySelector('#chat > .msg.kick[data-id="' + CSS.escape(fields.id) + '"]');
          if (row) row.classList.add('removed');
          target.selectedOptions[0]?.remove();
          get('preview').disabled = !target.value;
        }
      }
    } catch (e) {
      if (id === generation) note.textContent = e.message;
    } finally {
      if (id === generation) dialog.inert = false;
    }
  }
  open.onclick = () => {
    if (concealed()) return;
    dialog.showModal();
    refresh();
  };
  get('connect').onclick = () => {
    const clientId = get('client').value, secret = get('secret').value;
    get('client').value = get('secret').value = '';
    authorize.hidden = true;
    run({ action: 'connect', clientId, secret, moderate: get('moderate').checked });
  };
  get('disconnect').onclick = () => run({ action: 'disconnect' });
  get('refresh').onclick = refresh;
  choice.onchange = () => {
    confirm.replaceChildren();
    get('duration').hidden = choice.value !== 'timeout';
  };
  target.onchange = minutes.oninput = () => confirm.replaceChildren();
  get('preview').onclick = () => {
    if (!target.value || (choice.value === 'timeout' && !minutes.reportValidity())) return;
    const action = choice.value, id = target.value, viewer = target.selectedOptions[0].dataset.viewer;
    const duration = minutes.valueAsNumber;
    const line = create('p', choice.selectedOptions[0].text + ' · ' + viewer + ' in #' + state.channel +
      (action === 'timeout' ? ' for ' + duration + ' minutes' : ''));
    const proceed = create('button', 'Confirm on Kick');
    proceed.onclick = () => run({ action, id, viewer, minutes: duration });
    confirm.replaceChildren(line, proceed);
  };
  dialog.querySelector('[data-close]').onclick = close;
  dialog.onclose = clear;
  function configure(data) {
    const enabled = data.features.some(f => f.id === 'kickTools' && f.on);
    if (profile === data.active && enabled === !open.hidden) return;
    close();
    publish(null);
    profile = data.active;
    open.hidden = !enabled;
    if (enabled) refresh();
  }
  window.addEventListener('zzb-event', ({ detail }) => {
    if (detail.type === 'profile') configure(detail);
  });
  window.addEventListener('chat-concealed', close);
  window.addEventListener('chat-settings', () => { publish(null); refresh(); });
  window.addEventListener('zzb-disconnected', () => { close(); publish(null); });
  window.addEventListener('chat-replay', () => { if (!state && profile) refresh(); });
  fetch('/api/profiles').then(r => r.json()).then(data => { if (!profile) configure(data); }).catch(() => {});
})();
