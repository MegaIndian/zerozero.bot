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
  const name = Object.assign(el('input'), { placeholder: 'e.g. Chat mod 1', maxLength: 50, autocomplete: 'off' });
  const caption = el('span', 'Person or device');
  const label = el('label');
  label.append(caption);
  const tablet = button('My iPad', () => {
    name.value = 'My iPad';
    resetConsent();
    remote.focus();
    status.textContent = 'For a separate device, review the controls and turn on internet sharing below.';
  });
  const savedName = Object.assign(el('input'), {placeholder:'Saved deck name', maxLength:50});
  savedName.setAttribute('aria-label','Saved deck name');
  label.append(name);
  const choices = el('div', '', 'deck-controls');
  const remote = Object.assign(el('input'), { type: 'checkbox' });
  const external = el('label', '', 'deck-choice');
  external.append(remote, 'Share over the internet with an iPad or moderator');
  const explanation = el('p', '', 'hint');
  const invite = button('Create local invite', () => {
    const ids = [...choices.querySelectorAll('input:checked')].map(c => c.value);
    if (!name.value.trim() || !ids.length) {
      status.textContent = 'Name the person or device and choose at least one control.';
      status.scrollIntoView({block:'nearest'});
      return;
    }
    if (!longRisk.hidden && !longConsent.checked) {
      status.textContent = 'Confirm extended access before sharing.';
      return longConsent.focus();
    }
    if (audience.checked && !publicConsent.checked) {
      status.textContent = 'Confirm public access before sharing.';
      return publicConsent.focus();
    }
    request({ action: 'invite', name: name.value.trim(), ids, hours:Number(duration.value), public: remote.checked, role:role.value, confirmSensitive:!audience.checked && approval.checked,
      ...(!longRisk.hidden && {longAccessConfirmed:true}),
      ...(audience.checked && {audience:true, audienceConfirmed:true}) });
    resetConsent();
  }, 'primary');
  function destination() {
    explanation.textContent = audience.checked ? 'Starts a temporary Cloudflare Quick Tunnel. Use a public title. Only built-in sounds and studio signals are available. All public decks share a 3-second cooldown.' : remote.checked
      ? 'Starts a temporary Cloudflare Quick Tunnel for the controller only. Anyone with the link and code can pair. Keep the bot open. The address may change after a disconnect.'
      : 'Local invites work in another browser on this computer. No public URL is created.';
    caption.textContent = audience.checked ? 'Public deck title' : 'Person or device';
    tablet.hidden = ask.hidden = audience.checked;
    if (!audience.checked && role.value === 'audience') role.value = 'custom';
    resetConsent();
    invite.textContent = audience.checked ? 'Create public link' : remote.checked ? 'Create internet invite' : 'Create local invite';
  }
  remote.onchange = destination;
  const access = el('section', '', 'deck-access');
  const active = el('div','','deck-sessions');
  const history = el('details', '', 'deck-history');
  const summary = el('summary', 'Button history');
  const filter = Object.assign(el('input'), { type:'search', placeholder:'Person, session, button or result', autocomplete:'off' });
  filter.setAttribute('aria-label', 'Filter button history');
  const entries = el('div', '', 'deck-entries');
  const warning = el('p', '', 'deck-status');
  const dates = new Intl.DateTimeFormat(undefined, { dateStyle:'medium', timeStyle:'medium' });
  const field = (title,input) => {
    const label = el('label',title);
    label.append(input);
    return label;
  };
  const select = options => {
    const menu = el('select');
    for (const [value,title] of options) menu.add(new Option(title,String(value)));
    return menu;
  };
  const scope = select([['all','All sessions'],['private','Paired and pending'],['public','Public links']]);
  const from = Object.assign(el('input'),{type:'date'});
  const through = Object.assign(el('input'),{type:'date'});
  const periods = [7,30,90,180,365,0].map(days=>[days,days ? days+' days' : 'Unlimited']);
  const privateDays = select(periods), publicDays = select(periods);
  const message = el('p','','deck-status');
  message.setAttribute('role','status');
  const page = el('span');
  const previousPage = button('Newer',()=>loadPage(cursors.slice(0,-1)));
  const nextPage = button('Older',()=>loadPage([...cursors,next]));
  const refreshHistory = button('Refresh history',()=>loadPage());
  const exports = row(button('Export CSV',()=>exportHistory('csv')),button('Export JSON',()=>exportHistory('json')));
  const policy = el('details');
  const savePolicy = button('Save retention',()=>{
    const change = {action:'retention',privateDays:Number(privateDays.value),publicDays:Number(publicDays.value),confirm:true};
    const shorter = key => change[key] && (!retention[key] || change[key] < retention[key]);
    if ((shorter('privateDays') || shorter('publicDays')) &&
        !confirm('Shortening retention permanently removes older events. Export them first if needed. Continue?')) return;
    loadPage([undefined],change);
  });
  policy.append(el('summary','History retention'),row(field('Private sessions',privateDays),field('Public links',publicDays)),
    el('p','Unlimited keeps events indefinitely and can use increasing disk space. Shorter periods remove older events.', 'hint'),savePolicy);
  history.append(summary,row(filter,refreshHistory),row(field('Access',scope),field('From',from),field('Through',through)),
    message,entries,row(page,previousPage,nextPage),el('p','Exports include all matching pages. Keep these files private.','hint'),exports,policy);
  let retention, cursors, next, sequence = 0, debounce, exporting = false;
  function resetHistory() {
    sequence++;
    clearTimeout(debounce);
    filter.value = from.value = through.value = message.textContent = page.textContent = '';
    scope.value = 'all';
    retention = undefined;
    next = null;
    cursors = [undefined];
    previousPage.disabled = nextPage.disabled = savePolicy.disabled = true;
    exporting = exports.inert = false;
  }
  function showHistory(data) {
    warning.textContent = data.auditSaved === false ? 'Could not save deck history. Some events may be missing after restart.' : '';
    if (data.retention && (!retention || retention.privateDays !== data.retention.privateDays || retention.publicDays !== data.retention.publicDays)) {
      retention = data.retention;
      privateDays.value = String(retention.privateDays);
      publicDays.value = String(retention.publicDays);
      savePolicy.disabled = false;
    }
  }
  function criteria() {
    const query = {action:'history', q:filter.value.trim(), scope:scope.value};
    if (from.value) query.from = +new Date(from.value+'T00:00:00');
    if (through.value) {
      const end = new Date(through.value+'T00:00:00');
      query.to = end.setDate(end.getDate()+1);
    }
    return query;
  }
  async function fetchHistory(query,current) {
    if (current !== session || !dialog.open || privateMode() || !profile) return;
    const res = await fetch('/api/decks',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...query,profile})});
    const data = await res.json();
    if (current !== session || !dialog.open || privateMode()) return;
    if (!res.ok || data.error || !Array.isArray(data.rows)) throw Error(data.error || 'Cannot read deck history. Try again.');
    if (data.profile !== profile || (window.chatProfile && window.chatProfile !== profile)) return close();
    return data;
  }
  function eventRow(entry) {
    const who = [entry.name,entry.device && 'Trusted device: '+entry.device,
      entry.audience ? 'Anonymous public link' : entry.public ? 'Internet' : 'Local','Session '+entry.session].filter(Boolean).join(' · ');
    const item = el('div');
    item.append(el('small',dates.format(entry.time)+' · '+who),
      el('strong',[entry.event,entry.control,entry.result].filter(Boolean).join(' · ')));
    if (entry.detail) item.append(el('small',entry.detail));
    return item;
  }
  async function loadPage(stack = [undefined],change) {
    clearTimeout(debounce);
    const stamp = ++sequence;
    message.textContent = 'Loading history…';
    previousPage.disabled = nextPage.disabled = true;
    if (change) history.inert = true;
    const current = session;
    try {
      const data = await fetchHistory(change || {...criteria(),cursor:stack.at(-1)},current);
      if (!data || stamp !== sequence) return;
      showHistory(data);
      if (change) {
        scope.value = 'all';
        filter.value = from.value = through.value = '';
      }
      cursors = stack;
      next = data.nextCursor;
      previousPage.disabled = stack.length < 2;
      nextPage.disabled = next == null;
      page.textContent = 'Page '+stack.length+' · '+data.rows.length+' events';
      entries.replaceChildren(...data.rows.map(eventRow));
      entries.scrollTop = 0;
      message.textContent = change ? 'Retention saved.' : data.rows.length ? '' : 'No matching events.';
    } catch (err) {
      if (stamp === sequence) {
        entries.replaceChildren();
        page.textContent = '';
        message.textContent = err.message;
      }
    } finally {
      if (change && current === session) history.inert = false;
    }
  }
  history.ontoggle = () => { if (history.open && profile) loadPage(); };
  filter.maxLength = 512;
  filter.oninput = () => {
    sequence++;
    clearTimeout(debounce);
    previousPage.disabled = nextPage.disabled = true;
    debounce = setTimeout(()=>loadPage(),200);
  };
  scope.onchange = from.onchange = through.onchange = () => loadPage();

  const columns = ['time','session','name','device','public','audience','event','control','result','detail'];
  function csvCell(value) {
    const text = String(value ?? '');
    const unsafe = /^[\s\u0000-\u001f]*[=+@\-＝＋＠－]|^[\t\r\n]/.test(text);
    return '"' + (unsafe ? "'" : '') + text.replaceAll('"','""') + '"';
  }
  async function exportHistory(format) {
    if (exporting) return;
    const current = session;
    const query = criteria();
    const csv = format === 'csv';
    const parts = [csv ? columns.join(',')+'\r\n' : '['];
    exporting = exports.inert = true;
    let count = 0;
    try {
      do {
        const data = await fetchHistory(query,current);
        if (!data) return;
        if (data.nextCursor != null && !(data.nextCursor > 0 && data.nextCursor < (query.cursor ?? Infinity)))
          throw Error('History changed. Refresh and export again.');
        for (const entry of data.rows) {
          parts.push(csv ? columns.map(key=>csvCell(key === 'time' ? new Date(entry.time).toISOString() : entry[key])).join(',')+'\r\n'
            : (count ? ',' : '')+JSON.stringify(entry));
          count++;
        }
        query.cursor = data.nextCursor;
        message.textContent = 'Preparing '+count+' events…';
      } while (query.cursor != null);
      if (!csv) parts.push(']');
      const url = URL.createObjectURL(new Blob(parts,{type:csv ? 'text/csv;charset=utf-8' : 'application/json'}));
      const link = Object.assign(el('a'),{href:url,download:'deck-history.'+format});
      setTimeout(()=>URL.revokeObjectURL(url),60000);
      link.click();
      message.textContent = 'Download requested for '+count+' events.';
    } catch (err) {
      if (current === session) message.textContent = err.message;
    } finally {
      if (current === session) exporting = exports.inert = false;
    }
  }
  const connection = el('p', '', 'hint');
  const stop = button('Stop all sharing', () => request({ action: 'stop' }), 'danger');
  const refresh = button('Refresh', () => request());
  const editor = el('section');
  const presets = el('select');
  presets.setAttribute('aria-label','Saved decks');
  const share = button('Share saved deck', () => {
    name.focus();
    status.textContent = 'Name the person or device, review the checked controls and choose local or internet access.';
  }, 'primary');
  const save = button('Save deck', () => {
    const ids = [...choices.querySelectorAll('input:checked')].map(c => c.value);
    if (ids.some(id=>id.startsWith('twitch:'))) {
      status.textContent = 'Uncheck Twitch permissions before saving. Add them separately to each invite.';
      return;
    }
    const title = savedName.value.trim();
    if ([...presets.options].some(o => o.value === title && title) && !confirm('Replace this saved deck? Existing sessions keep their controls.')) return;
    request({action:'saveTemplate', name:title, ids});
  });
  const remove = button('Remove deck', () => {
    if (presets.value && confirm('Remove the saved deck? Active sessions will stay open.'))
      request({action:'removeTemplate',name:presets.value});
  });
  const duration = el('select');
  duration.setAttribute('aria-label','Access after pairing');
  const period = h => h === 0 ? 'No time limit' : h + (h === 1 ? ' hour' : ' hours');
  for (const h of [1,2,4,8,12,24,0]) duration.add(new Option(period(h),String(h)));
  const audience = Object.assign(el('input'), { type:'checkbox' });
  const publicOption = el('label', '', 'deck-choice');
  publicOption.append(audience, 'Create a public deck instead of pairing one device');
  const publicSafe = c => ['sound:bell','sound:chime','sound:pop','sound:success'].includes(c.id) || /^signal:[0-3]$/.test(c.id);
  const roles = {custom:'Custom', owner:'Owner', trusted:'Trusted moderator', moderator:'Moderator', audience:'Public audience'};
  const sensitive = id => /^(action|count|alerts|twitch):/.test(id);
  function rolePicker(isPublic = null) {
    const picker = el('select');
    picker.setAttribute('aria-label','Role preset');
    for (const [key,title] of Object.entries(roles)) {
      if (isPublic === null || (key === 'audience') === isPublic) picker.add(new Option(title,key));
    }
    picker.value = isPublic ? 'audience' : 'custom';
    return picker;
  }
  function defaults(key) {
    return available.filter(c => {
      if (key === 'owner') return publicSafe(c) || c.id.startsWith('count:');
      if (key === 'trusted') return publicSafe(c) || c.id === 'inbox';
      if (key === 'moderator') return /^signal:[0-3]$/.test(c.id);
      return false;
    }).map(c => c.id);
  }
  function approvalOption(box) {
    const label = el('label', '', 'deck-choice deck-confirm');
    label.append(box, 'Ask me before manual actions, Twitch moderation or clips, counter changes and alert controls');
    return label;
  }
  const role = rolePicker();
  const approval = Object.assign(el('input'), {type:'checkbox', checked:true});
  const ask = approvalOption(approval);
  approval.onchange = resetConsent;
  const publicConsent = Object.assign(el('input'), { type:'checkbox' });
  const publicRisk = el('label', '', 'deck-choice');
  publicRisk.append(publicConsent, 'I understand anyone with the link can use and reshare this deck immediately, without a code.');
  const longConsent = Object.assign(el('input'), { type:'checkbox' });
  const longRisk = el('label', '', 'deck-choice');
  longRisk.append(longConsent, 'I understand these controls could stay available after the stream. I will revoke access when done.');
  const timing = el('p', '', 'hint');
  function resetConsent() {
    longConsent.checked = publicConsent.checked = false;
    longRisk.hidden = !['24','0'].includes(duration.value);
    publicRisk.hidden = !audience.checked;
    duration.setAttribute('aria-label', audience.checked ? 'Access from creation' : 'Access after pairing');
    timing.textContent = (audience.checked ? 'Access starts immediately.' : 'Pair within 10 minutes. Access starts at pairing.') +
      ' Revoking, switching profiles or quitting ends access. Internet access ends if the tunnel stops. Restarting does not restore access.';
  }
  duration.onchange = resetConsent;
  name.oninput = resetConsent;
  choices.onchange = () => {
    if (!audience.checked) role.value = 'custom';
    resetConsent();
  };
  let available = [];
  function updateChoices(ids) {
    const controls = audience.checked ? available.filter(publicSafe) : available;
    controlList(choices, controls, ids);
    if (!controls.length) choices.append(el('p', audience.checked ? 'Enable on-stream sounds or studio signals for a public deck.' : 'Enable a manual automation or a counter before creating a deck.', 'hint'));
    invite.disabled = !controls.length;
  }
  role.onchange = () => {
    if ((role.value === 'audience') !== audience.checked) {
      audience.checked = role.value === 'audience';
      changeMode();
    }
    approval.checked = true;
    presets.value = savedName.value = selection.textContent = '';
    share.disabled = remove.disabled = true;
    updateChoices(defaults(role.value));
    resetConsent();
  };
  audience.onchange = () => {
    role.value = audience.checked ? 'audience' : 'custom';
    changeMode();
    role.onchange();
  };
  function changeMode() {
    name.value = '';
    presets.value = '';
    share.disabled = remove.disabled = true;
    name.placeholder = audience.checked ? 'Public deck title' : 'e.g. Chat mod 1';
    remote.disabled = audience.checked;
    remote.checked = audience.checked;
    destination();
  };
  const setup = el('details');
  setup.append(el('summary', 'Set up cloudflared'), el('p',
    'Install Cloudflare’s cloudflared on the bot computer. Put it on PATH or set ZZB_CLOUDFLARED to the executable path and restart the bot. The bot starts the tunnel for you. Never point a tunnel at the main bot port.', 'hint'));
  const selection = el('p', '', 'hint');
  editor.append(el('h3','New invite'),row(presets,share,remove),selection,
    row(field('Role preset',role)),el('p','Presets replace the selection. Only checked controls are shared. Owner does not grant app access.', 'hint'),publicOption, row(label,tablet), el('h3', 'Allowed controls'),
    el('p','Review each selection. Manual actions can affect the stream. Twitch permissions apply only to this invite.', 'hint'),
    choices,ask,row(savedName,save),row(field('Access duration',duration)), timing, longRisk, external, explanation, publicRisk, invite, setup);
  const queue = el('section','','deck-queue');
  queue.hidden = true;
  const jump = button('',()=>queue.scrollIntoView({block:'center'}),'primary');
  jump.hidden = true;
  jump.setAttribute('aria-live','polite');
  const notice = button('', () => open.onclick(), 'deck-notice');
  notice.hidden = true;
  notice.setAttribute('aria-live','polite');
  document.body.append(notice);
  let queueKey, polling = false, revision = 0;
  function showApprovals(data) {
    const pending = (data.approvals || []).filter(a => a.expires > Date.now());
    notice.hidden = dialog.open || !pending.length || privateMode() || open.hidden;
    const title = 'Review deck requests (' + pending.length + ')';
    if (notice.textContent !== title) notice.textContent = title;
    jump.hidden = !dialog.open || !pending.length;
    if (jump.textContent !== title) jump.textContent = title;
    const key = dialog.open && !privateMode() ? JSON.stringify(pending) : '';
    if (key === queueKey) return;
    queueKey = key;
    queue.hidden = !key || !pending.length;
    queue.replaceChildren();
    if (queue.hidden) return;
    queue.append(el('h3','Waiting for your approval'));
    for (const item of pending) {
      const info = el('div');
      info.append(el('strong',item.name + ' · ' + item.control));
      if (item.context) info.append(el('p',item.context,'deck-context'));
      info.append(el('small','Expires ' + dates.format(item.expires)));
      queue.append(row(info,button('Deny',()=>request({action:'deny',id:item.id})),
        button('Approve',()=>request({action:'approve',id:item.id}),'primary')));
    }
  }
  // Update only the queue so a request cannot discard edits or expose a code.
  async function checkRequests() {
    if (open.hidden || privateMode()) return showApprovals({});
    if (polling || busy) return;
    const stamp = revision;
    polling = true;
    try {
      const result = await fetch('/api/decks?approvals=1',{cache:'no-store',signal:AbortSignal.timeout(5000)});
      const data = await result.json();
      if (stamp !== revision || busy || open.hidden || privateMode()) return;
      if (!result.ok || !data.profile || data.profile !== (profile || window.chatProfile || data.profile)) return showApprovals({});
      showApprovals(data);
    } catch {
      if (stamp === revision) showApprovals({});
    } finally { polling = false; }
  }
  const body = el('div');
  body.append(queue,connection, warning, history, access, row(el('h3', 'Invites and sessions'), refresh, stop),
    el('p','Trusted devices remember this invite in one browser. They keep the same expiry and need the original link and tunnel for internet access.', 'hint'), active, editor);
  const header = row(el('h2', 'Share a deck'),jump,button('Close', () => dialog.close()));
  header.className += ' deck-heading';
  dialog.append(header, status, body);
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
    revision++;
    showApprovals({});
    busy = false;
    profile = undefined;
    available = [];
    forget();
    name.value = '';
    name.placeholder = 'e.g. Chat mod 1';
    savedName.value = selection.textContent = '';
    role.value = 'custom';
    approval.checked = true;
    duration.value = '1';
    presets.replaceChildren();
    remote.checked = remote.disabled = audience.checked = false;
    destination();
    status.textContent = connection.textContent = '';
    history.open = false;
    history.inert = false;
    resetHistory();
    warning.textContent = '';
    for (const list of [choices, active, entries]) list.replaceChildren();
  }
  function close() {
    dialog.close();
    reset();
  }
  dialog.onclose = () => { reset(); checkRequests(); };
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
    const digits = el('strong');
    const reveal = button('Show code', () => {
      if (!pairing || Date.now() >= pairing.expires || privateMode()) return;
      digits.textContent = digits.textContent ? '' : pairing.code;
      reveal.textContent = digits.textContent ? 'Hide code' : 'Show code';
    });
    access.append(el('strong', pending.name + ' · ready to pair'),
      el('p', 'Copy the link and code separately before closing. The code works once for 10 minutes. Five failed attempts cancel the invite. Access after pairing · '+period(pending.hours)+'.', 'hint'),
      row(button('Copy link', () => copy('link')), button('Copy code', () => copy('code')), reveal, digits, button('Done', forget)));
    access.scrollIntoView({ block: 'nearest' });
  }
  function controlList(list, controls, ids) {
    list.replaceChildren();
    for (const control of controls) {
      const item = el('label', '', 'deck-choice');
      const box = Object.assign(el('input'), {type:'checkbox', value:control.id, checked:ids.includes(control.id)});
      item.append(box, control.label + (sensitive(control.id) ? ' · Sensitive' : '') + (control.value != null ? ' · ' + control.value : ''));
      list.append(item);
    }
  }
  function render(data, change) {
    resetConsent();
    if (data.templateError) status.textContent = data.templateError;
    if (change?.action === 'saveTemplate') {
      name.value = '';
      name.placeholder = 'e.g. Chat mod 1';
      remote.checked = remote.disabled = audience.checked = false;
      destination();
    }
    const previous = change?.action === 'saveTemplate' ? change.name : presets.value;
    presets.replaceChildren(new Option('Custom or saved deck',''), ...(data.templates || []).map(t => new Option(t.name,t.name)));
    presets.value = (data.templates || []).some(t => t.name === previous) ? previous : '';
    share.disabled = remove.disabled = !presets.value;
    presets.onchange = () => {
      status.textContent = data.templateError || '';
      const template = data.templates.find(t => t.name === presets.value);
      share.disabled = remove.disabled = !template;
      savedName.value = template?.name || '';
      duration.value = '1';
      name.value = '';
      name.placeholder = 'e.g. Chat mod 1';
      remote.checked = remote.disabled = audience.checked = false;
      destination();
      role.value = 'custom';
      approval.checked = true;
      updateChoices(template?.ids || []);
      selection.textContent = template?.ids.some(id => !data.controls.some(c => c.id === id))
        ? 'Some saved controls are unavailable. Only checked controls will be shared.'
        : template ? 'Adjust the controls for this invite. The saved deck stays the same unless you save it again.' : '';
    };
    const relay = {
      connected:'Internet relay connected', connecting:'Connecting to Cloudflare…',
      path:'cloudflared will be checked on PATH when you share online',
      found:'cloudflared file found', missing:'Check the ZZB_CLOUDFLARED path'
    };
    connection.textContent = (data.remote ? 'Internet sharing on' : data.local ? 'Local controller running' : 'Sharing off') +
      ' · ' + relay[data.relay];
    available = data.controls;
    updateChoices([...choices.querySelectorAll('input:checked')].map(c => c.value));
    if (change?.action === 'removeTemplate') presets.onchange();
    stop.disabled = !data.local && !data.remote && !data.invites.length;
    if (pairing && !data.invites.some(i => i.id === pairing.id && !i.paired)) forget();
    if (data.link) {
      if (data.code) revealControls(data);
      else forget();
      presets.value = '';
      presets.onchange();
    }
    active.replaceChildren();
    if (!data.invites.length) active.append(el('p', 'No active invites or sessions.', 'hint'));
    for (const item of data.invites) {
      const info = el('div');
      info.append(el('strong', item.name), el('small', (item.audience ? roles.audience : roles[item.role] || roles.custom) +
        (item.trusted ? ' · Trusted device' : '') + (item.confirmSensitive ? ' · Approval required' : '')),
         el('small', (item.audience ? 'Public link' : item.paired ? 'Paired' : 'Waiting for pairing · ' + period(item.hours) + ' after pairing') +
        (item.public ? ' · Internet' : ' · Local') + (item.expires === null ? ' · No time limit' : ' · expires ' + dates.format(item.expires))),
        el('small', item.ids.map(id => data.controls.find(c => c.id === id)?.label || 'Unavailable control').join(', ')));
      const edit = el('section');
      edit.hidden = true;
      const list = el('div', '', 'deck-controls');
      const preset = rolePicker(!!item.audience);
      preset.disabled = !!item.audience;
      const check = Object.assign(el('input'), {type:'checkbox'});
      const risk = Object.assign(el('input'), {type:'checkbox'});
      const acknowledgement = el('label','','deck-choice');
      acknowledgement.append(risk,'Anyone with this public link can use these controls immediately.');
      preset.onchange = () => {
        if (item.audience) return;
        controlList(list,data.controls,defaults(preset.value));
        check.checked = true;
      };
      list.onchange = () => {
        if (!item.audience) preset.value = 'custom';
        risk.checked = false;
      };
      const apply = button('Apply permissions', () => {
        const ids = [...list.querySelectorAll('input:checked')].map(box => box.value);
        if (!ids.length) { status.textContent = 'Choose a control or revoke access.'; return; }
        if (item.audience && !risk.checked) {
          status.textContent = 'Confirm public access before applying changes.';
          return risk.focus();
        }
        request({action:'permissions', id:item.id, ids,role:preset.value,confirmSensitive:!item.audience && check.checked,
          ...(item.audience && {audienceConfirmed:true})});
        risk.checked = false;
      }, 'primary');
      edit.append(el('strong','Controls for ' + item.name),row(preset),list,item.audience ? acknowledgement : approvalOption(check),row(apply,button('Cancel',()=>{edit.hidden=true;})));
      if (item.audience && data.remote) {
        const copyPublic = button('Copy public link', async () => {
          if (!dialog.open || privateMode() || (item.expires !== null && Date.now() >= item.expires)) return;
          try {
            await navigator.clipboard.writeText(data.remote + '/#public:' + item.id);
            copyPublic.textContent = 'Public link copied';
          } catch { copyPublic.textContent = 'Clipboard blocked. Allow access and retry.'; }
        });
        info.append(copyPublic);
        if (change?.audience && data.link?.endsWith('#public:' + item.id)) {
          status.textContent = 'Public deck active. Anyone with the link can use it.';
          requestAnimationFrame(() => copyPublic.scrollIntoView({block:'nearest'}));
        }
      }
      active.append(row(info, button('Edit controls', () => {
        preset.value = item.audience ? 'audience' : (Object.hasOwn(roles,item.role) && item.role !== 'audience' ? item.role : 'custom');
        check.checked = !!item.confirmSensitive;
        risk.checked = false;
        controlList(list,item.audience ? data.controls.filter(publicSafe) : data.controls,item.ids);
        edit.hidden = false;
        edit.scrollIntoView({block:'nearest'});
      }), button(item.trusted ? 'Revoke ' + item.name : 'Revoke', () => request({ action: 'revoke', id: item.id }),'danger')),edit);
    }
    showApprovals(data);
    showHistory(data);
    if (history.open && !history.inert) loadPage();
  }

  async function request(change) {
    if (busy || privateMode() || !dialog.open) return;
    revision++;
    const current = session;
    busy = body.inert = true;
    status.textContent = change?.public ? 'Connecting to Cloudflare…' : 'Loading…';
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
      if (change?.action === 'approve' || change?.action === 'deny') {
        // A decision should not replace a permission edit in progress.
        showApprovals(data);
        showHistory(data);
        status.textContent = change.action === 'approve' ? 'Request approved.' : 'Request denied.';
        if (history.open && !history.inert) loadPage();
        return;
      }
      render(data, change);
      if (!data.templateError && change?.action === 'permissions') status.textContent = 'Permissions updated.';
      if (!data.templateError && change?.action === 'saveTemplate') status.textContent = 'Deck saved.';
    } catch (err) {
      if (current === session) {
        status.textContent = err.message;
        status.scrollIntoView({block:'nearest'});
      }
    } finally {
      if (current === session) busy = body.inert = false;
    }
  }
  open.onclick = () => {
    if (privateMode()) return;
    reset();
    stop.disabled = invite.disabled = true;
    dialog.showModal();
    dialog.scrollTop = 0;
    request();
  };
  window.addEventListener('zzb-event', ({ detail }) => {
    if (detail.type === 'profile' && (profile !== detail.active || detail.features?.some(f => f.id === 'decks' && !f.on))) {
      revision++;
      showApprovals({});
      if (dialog.open) close();
    }
  });
  setInterval(checkRequests, 2500);
  new MutationObserver(() => {
    if (privateMode()) {
      revision++;
      showApprovals({});
      if (dialog.open) close();
    }
  })
    .observe(document.body, { attributes: true, attributeFilter: ['class'] });
})();
