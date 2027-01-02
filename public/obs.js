// OBS window: connect to OBS, switch scenes, show or hide sources, mute audio, hotkeys,
// MIC MUTED on stage and Stream Deck links. Only the scenes and sources you made in OBS:
// nothing is created, renamed or deleted there. Self-contained, like onstream.js.
(() => {
  if (new URLSearchParams(location.search).has('overlay')) return;
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = '/obs.css';
  document.head.append(css);

  const el = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids);
    return n;
  };
  const post = async (path, body = {}) => {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { status: res.status, data });
    return data;
  };

  const nav = document.querySelector('nav.nav');
  const openBtn = nav
    ? el('button', { id: 'open-obs', type: 'button', className: 'nav-item' }, el('span', { className: 'ico', textContent: '◧' }), 'OBS')
    : el('button', { id: 'open-obs', type: 'button', textContent: 'OBS' });
  openBtn.querySelector('.ico')?.setAttribute('aria-hidden', 'true');
  if (nav) nav.append(openBtn);
  else document.querySelector('#bar .actions, .actions')?.prepend(openBtn);

  const dlg = el('dialog', { id: 'obs', className: 'wide' });
  dlg.innerHTML = `
    <div class="dlg-head"><h2>OBS</h2><button type="button" data-close aria-label="Close">✕</button></div>
    <p class="hint">Switches between the scenes you made in OBS, shows or hides their sources and mutes audio. It never adds, renames or deletes anything in OBS.</p>

    <details class="conn" data-conn>
      <summary><span class="obs-status" data-status>Not connected</span> <span class="obs-live" data-live hidden></span></summary>
      <p class="error" data-error hidden></p>
      <p class="hint">Connect once to control OBS on this computer. Zero Zero uses the local OBS WebSocket settings and reconnects until you disconnect.</p>
      <div class="buttons">
        <button type="button" class="primary" data-local-connect>Connect to local OBS</button>
        <button type="button" data-disconnect>Disconnect</button>
      </div>
      <details data-manual><summary>Manual connection or another computer</summary>
      <form data-connect>
        <div class="row">
          <label>Address <input name="host" autocomplete="off" placeholder="127.0.0.1"></label>
          <label class="port">Port <input name="port" inputmode="numeric" autocomplete="off" placeholder="4455"></label>
        </div>
        <label>Password <input name="password" type="password" autocomplete="new-password" placeholder="Paste the OBS WebSocket password"></label>
        <p class="hint">In OBS: <b>Tools → WebSocket Server Settings</b>. Tick <b>Enable WebSocket server</b>, then <b>Show Connect Info</b> shows the Server IP, Server Port and Server Password to copy here. On the same computer the address is 127.0.0.1. The password goes in your computer's password store and is never shown here again.</p>
        <div class="buttons">
          <button class="primary" data-connect-btn>Connect</button>
          <button type="button" data-forget hidden>Forget password</button>
        </div>
      </form>
      </details>
    </details>

    <div data-body>
      <h3>Scenes <small class="hint">click to go live</small></h3>
      <div class="scenes" data-scenes></div>

      <h3>Sources in <select data-scene-pick aria-label="Scene"></select></h3>
      <div data-sources></div>

      <h3>Audio</h3>
      <div data-audio></div>

      <h3>Hotkeys</h3>
      <p class="hint" data-hk-note></p>
      <div data-hotkeys></div>
      <form class="hk-form" data-hk-form>
        <button type="button" class="hk-record" data-record>Click, then press the keys</button>
        <select name="action" aria-label="What it does">
          <option value="scene">Switch to scene</option>
          <option value="mute">Mute / unmute</option>
        </select>
        <select name="target" aria-label="Scene or audio source"></select>
        <button class="primary">Add hotkey</button>
        <div class="hk-warn" data-hk-warn hidden></div>
      </form>

      <h3>MIC MUTED on stream</h3>
      <label class="toggle"><input type="checkbox" data-mic-on><span class="switch" aria-hidden="true"></span> Show a red <b>MIC MUTED</b> box on stream while this is muted:</label>
      <select data-mic-input aria-label="Audio source to watch"></select>
      <p class="hint">It shows in the On stream Browser Source, <code>${location.origin}/stage.html</code>.</p>

      <h3>Stream Deck</h3>
      <p class="hint">Use the Stream Deck's <b>Website</b> action, tick <b>GET request in background</b>, and paste a link. Anyone with a link can press that button, so keep them private; <button type="button" class="linkish" data-new-link>make new links</button> if one gets out.</p>
      <div class="deck-row" data-explosion><b class="what">Explosion</b></div>
      <p class="hint">Use your full On stream source or add a Browser Source above gameplay at 1920 × 1080 with <code>${location.origin}/stage.html?only=explosion</code>. Add <code>&amp;boom=30</code> for sound (0–100). Resume alerts before pressing.</p>
      <div data-deck></div>
    </div>`;
  document.body.append(dlg);
  const $ = (s) => dlg.querySelector(s);

  $('[data-explosion]').append(copyButton({ action: 'explosion' }));
  let state = null;
  let hk = { hotkeys: [], status: { note: '', failed: [], last: null } };
  let pickedScene = null; // null = follow the live scene

  function copyButton(target) {
    const b = el('button', { type: 'button', textContent: 'Copy' });
    b.onclick = async () => {
      b.disabled = true;
      try {
        const { link } = await post('/api/obs/deck/link', target);
        if (!dlg.open || !b.isConnected) return;
        try {
          await navigator.clipboard.writeText(link);
          b.textContent = 'Copied';
        } catch { flash('Allow clipboard access to copy a Stream Deck link.'); }
      } catch (err) { flash(err.message); }
      finally { b.disabled = false; }
      setTimeout(() => (b.textContent = 'Copy'), 1500);
    };
    return b;
  }
  const flash = (msg) => {
    const p = $('[data-error]');
    p.textContent = msg;
    p.hidden = !msg;
    if (msg) $('[data-conn]').open = true;
  };
  const act = (p) => p.catch((err) => flash(err.message));

  function options(select, names, value, empty) {
    select.replaceChildren(...(names.length ? names : [null]).map((n) => el('option', { value: n ?? '', textContent: n ?? empty })));
    if (names.includes(value)) select.value = value;
  }

  function render() {
    const s = state;
    if (!s) return;
    const connected = s.status === 'connected';
    const st = $('[data-status]');
    st.dataset.state = s.status;
    st.textContent = connected
      ? `Connected to OBS${s.collection ? ` · ${s.collection}` : ''}`
      : s.status === 'connecting' ? 'Connecting to OBS…' : s.status === 'error' ? 'Not connected' : 'OBS is not connected';
    const live = $('[data-live]');
    live.hidden = !(s.streaming || s.recording);
    live.textContent = [s.streaming && 'LIVE', s.recording && 'REC'].filter(Boolean).join(' · ');
    const errorText = $('[data-error]');
    if (s.status === 'error') { errorText.textContent = s.error; errorText.hidden = false; }
    else errorText.hidden = true;
    const f = $('[data-connect]');
    if (document.activeElement?.form !== f) {
      f.host.value = s.host;
      f.port.value = s.port;
    }
    f.password.placeholder = s.hasPassword ? 'Saved (type a new one to change it)' : 'Paste the OBS WebSocket password';
    $('[data-forget]').hidden = !s.hasPassword;
    $('[data-local-connect]').hidden = connected && s.useLocalSettings;
    $('[data-disconnect]').hidden = !s.enabled;
    $('[data-connect-btn]').textContent = s.enabled ? 'Save and reconnect' : 'Connect';
    if (!connected && !$('[data-conn]').open && !s.enabled) $('[data-conn]').open = true;
    $('[data-body]').classList.toggle('offline', !connected);

    // Scenes
    $('[data-scenes]').replaceChildren(
      ...(s.scenes.length
        ? s.scenes.map((sc) => {
            const b = el('button', { type: 'button', className: `scene${sc.name === s.current ? ' live' : ''}${sc.name === s.preview ? ' preview' : ''}`, textContent: sc.name });
            if (sc.name === s.current) b.setAttribute('aria-current', 'true');
            b.title = sc.name === s.current ? 'Live now' : `Go live with ${sc.name}`;
            b.onclick = () => { pickedScene = null; act(post('/api/obs/scene', { name: sc.name })); };
            return b;
          })
        : [el('p', { className: 'hint', textContent: connected ? 'OBS has no scenes.' : 'Connect OBS to see your scenes.' })]),
    );

    // Sources of the picked scene (the live one unless you pick another)
    const names = s.scenes.map((x) => x.name);
    if (pickedScene && !names.includes(pickedScene)) pickedScene = null;
    const showing = pickedScene ?? s.current;
    options($('[data-scene-pick]'), names, showing, '—');
    const scene = s.scenes.find((x) => x.name === showing);
    $('[data-sources]').replaceChildren(
      ...(scene?.sources.length
        ? scene.sources.map((src) => {
            const eye = el('button', { type: 'button', className: `eye${src.visible ? '' : ' off'}`, textContent: src.visible ? '👁' : '—' });
            eye.title = src.visible ? 'Showing: click to hide' : 'Hidden: click to show';
            eye.setAttribute('aria-label', `${src.visible ? 'Hide' : 'Show'} ${src.name}`);
            eye.setAttribute('aria-pressed', String(src.visible));
            eye.onclick = () => act(post('/api/obs/source', { scene: scene.name, source: src.name, visible: !src.visible }));
            return el('div', { className: `item${src.visible ? '' : ' off'}` }, eye, el('span', { className: 'what', textContent: src.name }), el('small', { textContent: src.kind }));
          })
        : [el('p', { className: 'hint', textContent: scene ? 'No sources in this scene.' : '' })]),
    );

    // Audio
    $('[data-audio]').replaceChildren(
      ...(s.audio.length
        ? s.audio.map((a) => {
            const b = el('button', { type: 'button', className: `mute${a.muted ? ' muted' : ''}`, textContent: a.muted ? 'Unmute' : 'Mute' });
            b.setAttribute('aria-label', `${a.muted ? 'Unmute' : 'Mute'} ${a.name}`);
            b.onclick = () => act(post('/api/obs/mute', { input: a.name }));
            return el(
              'div',
              { className: `item audio${a.muted ? ' is-muted' : ''}` },
              el('span', { className: 'what', textContent: a.name }),
              el('span', { className: 'muted-tag', textContent: a.muted ? 'MUTED' : 'on', hidden: false }),
              b,
            );
          })
        : [el('p', { className: 'hint', textContent: connected ? 'No audio sources.' : '' })]),
    );

    renderHotkeyTargets();
    // MIC MUTED
    $('[data-mic-on]').checked = s.micBox.on;
    const audioNames = s.audio.map((a) => a.name);
    const micNames = s.micBox.input && !audioNames.includes(s.micBox.input) ? [s.micBox.input, ...audioNames] : audioNames;
    options($('[data-mic-input]'), micNames, s.micBox.input || audioNames.find((n) => /mic/i.test(n)) || audioNames[0], 'Connect OBS first');

    // Stream Deck links
    const links = [
      ...s.scenes.map((sc) => [`Switch to ${sc.name}`, { action:'scene', name:sc.name }]),
      ...s.audio.map((a) => [`Mute / unmute ${a.name}`, { action:'mute', name:a.name }]),
      ...(scene?.sources ?? []).map((src) => [`Show / hide ${src.name} (in ${scene.name})`, { action:'source', scene:scene.name, name:src.name }]),
    ];
    $('[data-deck]').replaceChildren(
      ...(links.length
        ? links.map(([what, target]) => el('div', { className: 'deck-row' }, el('span', { className: 'what', textContent: what }), copyButton(target)))
        : [el('p', { className: 'hint', textContent: 'Connect OBS to get a link for each scene and audio source.' })]),
    );
  }

  // ---------- hotkeys ----------
  let recorded = '';
  let recording = false;
  let pendingConflict = null;

  function renderHotkeyTargets() {
    if (!state) return;
    const form = $('[data-hk-form]');
    const names = form.action.value === 'mute' ? state.audio.map((a) => a.name) : state.scenes.map((x) => x.name);
    const keep = form.target.value;
    options(form.target, names, keep || (form.action.value === 'mute' ? names.find((n) => /mic/i.test(n)) : undefined), 'Connect OBS first');
  }

  function renderHotkeys() {
    const st = hk.status;
    const note = $('[data-hk-note]');
    note.textContent = [st.note, st.last ? `Last pressed: ${st.last.combo} → ${st.last.result}` : ''].filter(Boolean).join(' ');
    note.classList.toggle('warn', st.method === 'none');
    const failed = new Map(st.failed.map((f) => [f.id, f.reason]));
    $('[data-hotkeys]').replaceChildren(
      ...(hk.hotkeys.length
        ? hk.hotkeys.map((h) => {
            const del = el('button', { type: 'button', textContent: 'Delete' });
            del.onclick = () => act(post('/api/obs/hotkeys/delete', { id: h.id }));
            const what = h.action === 'scene' ? `Switch to ${h.target}` : `Mute / unmute ${h.target}`;
            const row = el('div', { className: `item${failed.has(h.id) ? ' failed' : ''}` }, el('kbd', { textContent: h.combo }), el('span', { className: 'what', textContent: what }));
            if (failed.has(h.id)) row.append(el('small', { className: 'error', textContent: failed.get(h.id) }));
            row.append(del);
            return row;
          })
        : [el('p', { className: 'hint', textContent: 'None yet. Example: Ctrl+Alt+M to mute and unmute your mic, from inside a game.' })]),
    );
  }

  const KEY_NAMES = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', PageUp: 'PageUp', PageDown: 'PageDown', Home: 'Home', End: 'End', Insert: 'Insert', Delete: 'Delete', Space: 'Space' };
  function keyName(e) {
    const c = e.code;
    if (/^Key[A-Z]$/.test(c)) return c.slice(3);
    if (/^Digit\d$/.test(c)) return c.slice(5);
    if (/^Numpad\d$/.test(c)) return `Num${c.slice(6)}`;
    if (/^F\d{1,2}$/.test(c)) return c;
    return KEY_NAMES[c] ?? null;
  }
  const recordBtn = $('[data-record]');
  const warn = $('[data-hk-warn]');
  function showWarn(html, kind) {
    warn.hidden = !html;
    warn.className = `hk-warn ${kind ?? ''}`;
    warn.replaceChildren(...(Array.isArray(html) ? html : [html ?? '']));
  }
  recordBtn.onclick = () => {
    recording = true;
    recordBtn.classList.add('recording');
    recordBtn.textContent = 'Press the keys now…';
    recordBtn.focus();
  };
  recordBtn.addEventListener('blur', () => {
    if (!recording) return;
    recording = false;
    recordBtn.classList.remove('recording');
    recordBtn.textContent = recorded || 'Click, then press the keys';
  });
  recordBtn.addEventListener('keydown', async (e) => {
    if (!recording) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape' && !e.ctrlKey && !e.altKey) { recordBtn.blur(); return; }
    const key = keyName(e);
    if (!key) return; // just a modifier so far
    recorded = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Win', key].filter(Boolean).join('+');
    recording = false;
    recordBtn.classList.remove('recording');
    recordBtn.textContent = recorded;
    pendingConflict = null;
    try {
      const c = await post('/api/obs/hotkeys/check', { combo: recorded });
      recorded = c.combo;
      recordBtn.textContent = recorded;
      if (c.taken) showWarn(c.taken, 'bad');
      else if (c.obs.length) showConflict(c.obs, c.note);
      else showWarn(c.note || '', '');
    } catch (err) {
      showWarn(err.message, 'bad');
      recorded = '';
    }
  });

  function showConflict(list, note) {
    pendingConflict = recorded;
    const box = el('label', { className: 'toggle' }, el('input', { type: 'checkbox', name: 'useAnyway' }), el('span', { className: 'switch', ariaHidden: 'true' }), ' Use it anyway (both OBS and zerozero.bot will react to it)');
    showWarn([el('b', { textContent: `${recorded} is taken. ` }), el('span', { textContent: list.join('; ') + '.' }), note ? el('small', { textContent: ` ${note}` }) : '', el('br'), box], 'bad');
  }

  const hkForm = $('[data-hk-form]');
  hkForm.action.onchange = () => { hkForm.target.value = ''; renderHotkeyTargets(); };
  hkForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!recorded) { showWarn('Click the key box first and press the hotkey.', 'bad'); return; }
    const useAnyway = Boolean(warn.querySelector('[name=useAnyway]')?.checked) && pendingConflict === recorded;
    try {
      await post('/api/obs/hotkeys/save', { combo: recorded, action: hkForm.action.value, target: hkForm.target.value, useAnyway });
      recorded = '';
      pendingConflict = null;
      recordBtn.textContent = 'Click, then press the keys';
      showWarn('');
    } catch (err) {
      if (err.status === 409) showConflict(err.data.conflicts, err.data.note);
      else showWarn(err.message, 'bad');
    }
  });

  // ---------- connection, MIC MUTED, Stream Deck ----------
  $('[data-connect]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const body = { host: f.host.value.trim() || '127.0.0.1', port: f.port.value.trim() || 4455 };
    if (f.password.value) body.password = f.password.value;
    try {
      state = await post('/api/obs/connect', body);
      f.password.value = '';
      flash('');
      render();
    } catch (err) { flash(err.message); }
  });
  $('[data-local-connect]').onclick = async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      flash('');
      state = await post('/api/obs/connect-local');
      render();
    } catch (err) { flash(err.message); }
    finally { button.disabled = false; }
  };
  $('[data-disconnect]').onclick = () => act(post('/api/obs/disconnect').then((s) => { state = s; render(); }));
  $('[data-forget]').onclick = () => act(post('/api/obs/connect', { password: '' }).then((s) => { state = s; render(); }));
  $('[data-scene-pick]').onchange = (e) => { pickedScene = e.target.value === state.current ? null : e.target.value; render(); };
  const saveMic = () => act(post('/api/obs/stage', { on: $('[data-mic-on]').checked, input: $('[data-mic-input]').value }).then((r) => { state.micBox = r.micBox; }));
  $('[data-mic-on]').onchange = saveMic;
  $('[data-mic-input]').onchange = saveMic;
  $('[data-new-link]').onclick = () => act(post('/api/obs/deck/new-link').then((s) => { state = s; render(); }));

  // Live: the app's event stream (app.js) passes OBS changes on as 'zzb-event'.
  window.addEventListener('zzb-event', (e) => {
    const ev = e.detail;
    if (ev.type === 'obs' && state) {
      const { type, ...rest } = ev;
      state = { ...state, ...rest };
      if (dlg.open) render();
    } else if (ev.type === 'obs-hotkeys') {
      hk = { hotkeys: ev.hotkeys, status: ev.status };
      if (dlg.open) renderHotkeys();
    }
  });

  $('[data-close]').onclick = () => dlg.close();
  openBtn.onclick = async () => {
    dlg.showModal();
    try {
      const response = await fetch('/api/obs');
      const s = await response.json();
      if (!response.ok) throw new Error(s.error || 'Cannot load OBS settings.');
      state = s;
      hk = { hotkeys: s.hotkeys, status: s.hotkeyStatus };
      $('[data-conn]').open = s.status !== 'connected';
      render();
      renderHotkeys();
    } catch (err) {
      flash(err.message);
    }
  };
})();
