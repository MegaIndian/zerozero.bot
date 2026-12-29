// The desk never requests the viewer feed. Only the standalone OBS page reads it.
(() => {
  if (['overlay', 'chat', 'popout'].some(key => new URLSearchParams(location.search).has(key))) return;
  const open = document.getElementById('open-forbidden');
  const dialog = document.getElementById('forbidden');
  const field = id => document.getElementById('fw-' + id);
  const list = field('list'), seconds = field('seconds');
  let profile, controller, poll, clock, deadline, savedCount, revision, stateDuringAction;
  let dirty = false, pending = false;
  const visible = () => dialog.open && !open.hidden && profile === window.chatProfile;

  function message(id, text = '') {
    field(id).textContent = text;
    field(id).hidden = !text;
  }

  function conceal() {
    field('editor').hidden = true;
    field('phrases').open = false;
    list.value = '';
    dirty = false;
    revision = undefined;
  }

  function buttons() {
    list.disabled = seconds.disabled = field('stop').disabled = field('skip').disabled = pending;
    field('starter').hidden = savedCount !== 0 || !!list.value.trim();
    field('starter').disabled = pending;
    field('save').disabled = pending || !dirty;
    field('start').disabled = pending || dirty || savedCount < 2;
    field('ready').textContent = dirty ? 'Save your changes before starting.'
      : savedCount < 2 ? 'Save at least two different phrases to start.' : '';
  }

  function tick() {
    const left = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
    const display = deadline ? Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0') : '—';
    if (field('time').textContent !== display) field('time').textContent = display;
  }

  function show(s, action) {
    if (typeof s.running !== 'boolean' || !Number.isInteger(s.count) || !Number.isInteger(s.hits) ||
        !Number.isInteger(s.intervalSeconds) || !Number.isInteger(s.revision) ||
        !Number.isFinite(s.endsAt) || !Number.isFinite(s.serverTime) ||
        (!s.running && (!Array.isArray(s.list) || s.list.length !== s.count))) throw new Error();
    if (s.running) {
      conceal();
    } else if (action === 'save' || revision === undefined || (!dirty && revision !== s.revision)) {
      list.value = s.list.join('\n');
      seconds.value = s.intervalSeconds;
      field('phrases').open = !s.count;
      revision = s.revision;
      dirty = false;
    }
    savedCount = s.count;
    field('running').hidden = !s.running;
    field('editor').hidden = s.running;
    const label = s.running ? 'Running' : 'Stopped';
    if (field('state').textContent !== label) field('state').textContent = label;
    field('state').classList.toggle('fw-live', s.running);
    field('count').textContent = s.count.toLocaleString();
    field('hits').textContent = s.hits.toLocaleString();
    deadline = s.running ? performance.now() + s.endsAt - s.serverTime : 0;
    tick();
    if (action === 'save') message('notice', 'Changes saved.');
  }

  function reset(label) {
    field('running').hidden = field('editor').hidden = true;
    field('state').textContent = label;
    field('state').classList.remove('fw-live');
    field('count').textContent = field('hits').textContent = '—';
    deadline = 0;
    tick();
  }

  async function sync(action) {
    if (!visible() || pending) return;
    const body = { action, profile };
    if (action === 'save') {
      if (!seconds.reportValidity()) return;
      body.list = list.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      body.intervalSeconds = Number(seconds.value);
    }
    clearTimeout(poll);
    controller?.abort();
    const own = controller = new AbortController();
    const timeout = setTimeout(() => own.abort(), 5000);
    pending = !!action;
    stateDuringAction = undefined;
    if (action) {
      message('error');
      message('notice');
      if (action === 'start') conceal();
      buttons();
    }
    let delay = 1000;
    try {
      const response = await fetch('/api/forbidden', {
        cache: 'no-store', signal: own.signal,
        ...(action && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      });
      const data = await response.json();
      if (!visible() || controller !== own) return;
      // A second desk may have started while our Save/Stop reply was in flight.
      // Do not restore an old list while we wait for an authoritative fresh read.
      if (stateDuringAction !== undefined && data.running !== stateDuringAction) {
        delay = 0;
        return;
      }
      if (!response.ok) {
        if (!action) throw new Error();
        // Only the stopped editor displays the server's line-number validation errors.
        message('error', response.status === 409 ? 'Reopen Forbidden words for the active profile.'
          : action === 'save' && response.status === 400 && typeof data.error === 'string' ? data.error
          : action === 'start' && response.status === 400 && typeof data.error === 'string' ? data.error
          : action === 'start' ? 'Check that Voice is listening and you have saved two different phrases.'
          : 'Could not update the challenge. Checking its status…');
        delay = 0;
        return;
      }
      show(data, action);
      delay = data.running ? 1000 : 8000;
    } catch {
      if (!visible() || controller !== own) return;
      reset('Reconnecting…');
      field('phrases').open = false;
      if (action) message('error', 'Could not confirm this change. Check the status before trying again.');
      delay = 2000;
    } finally {
      clearTimeout(timeout);
      if (controller === own) {
        pending = false;
        buttons();
        if (visible()) poll = setTimeout(() => sync(), delay);
      }
    }
  }

  open.onclick = () => {
    if (open.hidden || dialog.open) return;
    profile = window.chatProfile;
    conceal();
    reset('Checking…');
    message('notice');
    message('error');
    field('url').hidden = true;
    dialog.showModal();
    clock = setInterval(tick, 250);
    sync();
  };
  field('close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    clearTimeout(poll);
    clearInterval(clock);
    controller?.abort();
    controller = undefined;
    pending = false;
    conceal();
  });
  document.addEventListener('visibilitychange', () => {
    if (!visible()) return;
    if (document.hidden) field('phrases').open = false;
    else sync();
  });
  // A second desk may have started the challenge while this editor was open.
  window.addEventListener('zzb-event', ({ detail }) => {
    if (!visible() || detail.type !== 'forbidden-state') return;
    if (detail.running) {
      conceal();
      message('error');
    }
    if (pending) stateDuringAction = detail.running;
    else sync();
  });
  for (const id of ['save', 'start', 'stop', 'skip']) field(id).onclick = () => sync(id);
  list.oninput = seconds.oninput = () => {
    dirty = true;
    message('error');
    message('notice');
    buttons();
  };
  field('starter').onclick = async () => {
    const own = controller;
    const empty = () => visible() && !field('editor').hidden && own === controller &&
      !pending && savedCount === 0 && !list.value.trim();
    if (!empty()) return;
    field('starter').disabled = true;
    try {
      const response = await fetch('/forbidden-starter.txt', { signal: AbortSignal.timeout(4000) });
      if (!response.ok) throw new Error();
      const text = (await response.text()).trim();
      if (!empty()) return;
      field('phrases').open = false;
      list.value = text;
      list.oninput();
      message('notice', 'Loaded 150 phrases for @death, @hurt and @heal. Save changes to keep them.');
    } catch {
      if (empty()) message('error', 'Could not load the starter list. Try again or enter your own phrases.');
    } finally {
      if (empty()) buttons();
    }
  };
  field('copy').onclick = async () => {
    const url = new URL('/forbidden-overlay.html', location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      field('url').hidden = true;
      message('notice', 'OBS address copied.');
    } catch {
      field('url').value = url;
      field('url').hidden = false;
      field('url').select();
      message('notice', 'Copy the selected address into OBS.');
    }
  };
})();
