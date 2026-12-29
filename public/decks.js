// Owner view. The paired controller is served separately and has no access
// to this page or its API. Keep pairing secrets in this dialog's memory only.
(() => {
  const params = new URLSearchParams(location.search);
  if (['overlay', 'popout', 'chat'].some(key => params.has(key))) return;
  const open = document.getElementById('open-decks');
  if (!open) return;
  const el = (tag, text = '', className = '') => Object.assign(document.createElement(tag), { textContent: text, className });
  const row = (...items) => {
    const group = el('div', '', 'deck-row');
    group.append(...items);
    return group;
  };
  const button = (text, fn, css = '') => Object.assign(el('button', text, css), { type: 'button', onclick: fn });
  const dialog = el('dialog');
  dialog.id = 'deck-owner';
  dialog.setAttribute('aria-label', 'Share a deck');
  const status = el('p', '', 'deck-status');
  status.setAttribute('role', 'status');
  const name = Object.assign(el('input'), { placeholder: 'e.g. Moderator controls', maxLength: 50, autocomplete: 'off' });
  const label = el('label', 'Deck name');
  label.append(name);
  const choices = el('div', '', 'deck-controls');
  const remote = Object.assign(el('input'), { type: 'checkbox' });
  const external = el('label', '', 'deck-choice');
  external.append(remote, 'Use a temporary public URL for remote testing');
  const explanation = el('p', '', 'hint');
  const invite = button('Create local invite', () => {
    const ids = [...choices.querySelectorAll('input:checked')].map(c => c.value);
    if (!name.value.trim() || !ids.length) {
      status.textContent = 'Enter a deck name and choose at least one control.';
      return;
    }
    request({ action: 'invite', name: name.value.trim(), ids, hours:Number(duration.value), public: remote.checked });
  }, 'primary');
  function destination() {
    explanation.textContent = remote.checked
      ? 'Starts a public Cloudflare tunnel to the controller using cloudflared. No account is needed. Anyone with both the link and code can pair. Use only for testing.'
      : 'Local invites work in another browser on this computer. No public URL is created.';
    invite.textContent = remote.checked ? 'Start tunnel and create invite' : 'Create local invite';
  }
  remote.onchange = destination;
  const access = el('section', '', 'deck-access');
  const active = el('div');
  const activity = el('div');
  const connection = el('p', '', 'hint');
  const stop = button('Stop all sharing', () => request({ action: 'stop' }), 'danger');
  const refresh = button('Refresh', () => request());
  const editor = el('section');
  const presets = el('select');
  presets.setAttribute('aria-label','Saved deck templates');
  const save = button('Save template', () => {
    const ids = [...choices.querySelectorAll('input:checked')].map(c => c.value);
    if (ids.some(id=>id.startsWith('twitch:'))) {
      status.textContent = 'Uncheck Twitch permissions before saving. Add them separately to each invite.';
      return;
    }
    request({action:'saveTemplate', name:name.value, ids});
  });
  const remove = button('Remove template', () => {
    if (presets.value && confirm('Remove the saved template? Active sessions will stay open.'))
      request({action:'removeTemplate',name:presets.value});
  });
  const duration = el('select');
  duration.setAttribute('aria-label','Access after pairing');
  for (const h of [8,4,2,1]) duration.add(new Option(h+' hour'+(h===1?'':'s')+' after pairing',String(h)));
  editor.append(row(presets,remove),label, el('h3', 'Allowed controls'), choices,row(save,duration), external, explanation, invite);
  const body = el('div');
  body.append(connection, editor, access, row(el('h3', 'Invites and sessions'), refresh, stop), active, el('h3', 'Recent activity'), activity);
  dialog.append(row(el('h2', 'Share a deck'), button('Close', () => dialog.close())), status, body);
  document.body.append(dialog);

  const privateMode = () => document.body.classList.contains('ct-private');
  let profile, pairing, timer, session = 0, busy = false;
  function forget() {
    clearTimeout(timer);
    pairing = null;
    access.replaceChildren();
    access.hidden = false;
  }
  function reset() {
    session++;
    busy = false;
    profile = undefined;
    forget();
    name.value = '';
    presets.replaceChildren();
    remote.checked = false;
    destination();
    status.textContent = connection.textContent = '';
    for (const list of [choices, active, activity]) list.replaceChildren();
  }
  function close() {
    dialog.close();
    reset();
  }
  dialog.onclose = reset;
  function revealControls(data) {
    const id = data.link.split('#').pop();
    const pending = data.invites.find(i => i.id === id && !i.paired);
    if (!pending) return;
    forget();
    pairing = { id, link: data.link, code: data.code, expires: pending.expires };
    timer = setTimeout(forget, Math.max(0, pending.expires - Date.now()));
    async function copy(key) {
      if (!pairing || Date.now() >= pairing.expires || !dialog.open || privateMode()) return;
      try {
        await navigator.clipboard.writeText(pairing[key]);
        status.textContent = key === 'link' ? 'Link copied. Share the code separately.' : 'Pairing code copied.';
      } catch { status.textContent = 'Clipboard unavailable. Allow clipboard access for this app to copy.'; }
    }
    access.append(el('strong', pending.name + ' · ready to pair'),
      el('p', 'Copy the link and code separately before closing. The code works once for 10 minutes. Five failed attempts cancel the invite. Access after pairing · '+pending.hours+'h.', 'hint'),
      row(button('Copy link', () => copy('link')), button('Copy code', () => copy('code')), button('Done', forget)));
    access.scrollIntoView({ block: 'nearest' });
  }
  function render(data) {
    if (data.templateError) status.textContent = data.templateError;
    const previous = presets.value;
    presets.replaceChildren(new Option('Choose a template',''), ...(data.templates || []).map(t => new Option(t.name,t.name)));
    presets.value = (data.templates || []).some(t => t.name === previous) ? previous : '';
    remove.disabled = !presets.value;
    presets.onchange = () => {
      const template = data.templates.find(t => t.name === presets.value);
      remove.disabled = !template;
      name.value = template?.name || '';
      for (const box of choices.querySelectorAll('input')) box.checked = !!template?.ids.includes(box.value);
      status.textContent = template?.ids.some(id => !data.controls.some(c => c.id === id)) ? 'Some saved controls are disabled or unavailable.' : '';
    };
    connection.textContent = data.remote ? 'Public testing tunnel active' : data.local ? 'Local controller running' : 'Sharing is off';
    const selected = new Set([...choices.querySelectorAll('input:checked')].map(c => c.value));
    choices.replaceChildren();
    for (const control of data.controls) {
      const item = el('label', '', 'deck-choice');
      const box = Object.assign(el('input'), { type: 'checkbox', value: control.id, checked: selected.has(control.id) });
      item.append(box, control.label + (control.value != null ? ' · ' + control.value : ''));
      if (control.id.startsWith('twitch:')) item.title = 'This grants real Twitch access until revoked, disconnected or expired.';
      choices.append(item);
    }
    if (!data.controls.length) choices.append(el('p', 'Enable a manual automation or a counter before creating a deck.', 'hint'));
    invite.disabled = !data.controls.length;
    stop.disabled = !data.local && !data.remote && !data.invites.length;
    if (pairing && !data.invites.some(i => i.id === pairing.id && !i.paired)) forget();
    if (data.link && data.code) {
      revealControls(data);
      name.value = '';
      remote.checked = false;
      destination();
      for (const box of choices.querySelectorAll('input:checked')) box.checked = false;
    }
    active.replaceChildren();
    if (!data.invites.length) active.append(el('p', 'No active invites or sessions.', 'hint'));
    for (const item of data.invites) {
      const info = el('div');
      info.append(el('strong', item.name), el('small', (item.paired ? 'Paired' : 'Waiting for pairing') +
        ' · expires ' + new Date(item.expires).toLocaleString()),
        el('small', item.ids.map(id => data.controls.find(c => c.id === id)?.label || 'Unavailable control').join(', ')));
      active.append(row(info, button('Revoke', () => request({ action: 'revoke', id: item.id }))));
    }
    activity.replaceChildren(...data.activity.map(line => el('small', line)));
    if (!data.activity.length) activity.append(el('p', 'No activity yet.', 'hint'));
  }

  async function request(change) {
    if (busy || privateMode() || !dialog.open) return;
    const current = session;
    busy = body.inert = true;
    status.textContent = change?.public ? 'Starting the test tunnel…' : 'Loading…';
    try {
      const res = await fetch('/api/decks', change ? {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...change, profile }),
      } : { cache: 'no-store' });
      const data = await res.json();
      if (current !== session || !dialog.open || privateMode()) return;
      if (!res.ok || data.error) throw new Error(data.error || 'Could not load decks.');
      if (!data.profile || (profile && profile !== data.profile) || (window.chatProfile && window.chatProfile !== data.profile)) return close();
      profile = data.profile;
      status.textContent = '';
      render(data);
    } catch (err) {
      if (current === session) status.textContent = err.message;
    } finally {
      if (current === session) busy = body.inert = false;
    }
  }
  open.onclick = () => {
    if (privateMode()) return;
    reset();
    stop.disabled = invite.disabled = true;
    dialog.showModal();
    request();
  };
  window.addEventListener('zzb-event', ({ detail }) => {
    if (dialog.open && detail.type === 'profile' &&
      (profile !== detail.active || detail.features?.some(f => f.id === 'decks' && !f.on))) close();
  });
  new MutationObserver(() => { if (dialog.open && privateMode()) close(); })
    .observe(document.body, { attributes: true, attributeFilter: ['class'] });
})();
