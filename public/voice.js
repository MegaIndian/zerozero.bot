// Voice window: live text of what you say, saving it, and "When I say…" voice actions.
// Self-contained like ask.js: adds its own menu item, side panel and styles.
//
// Speech becomes text in the local worker or the desktop listener helper. Audio stays local.
// Text goes to the app while a sentence is still being said: every third of a
// second or so ('talking'), at the first short pause ('pause') and when it is over ('final').
(() => {
  const page = new URLSearchParams(location.search);
  if (page.has('overlay') || page.has('popout') || page.has('chat')) return; // only the main window listens

  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = '/voice.css';
  document.head.append(css);

  const el = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids.filter((k) => k != null && k !== false));
    return n;
  };
  const get = async (path) => {
    const res = await fetch(path);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong.');
    return data;
  };
  const post = async (path, body = {}) => {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong.');
    return data;
  };
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  // ---------- menu item, above AI Predictions ----------
  const prBtn = document.getElementById('open-predictions');
  const openBtn = el('button', { id: 'open-voice', type: 'button', className: 'nav-item' },
    el('span', { className: 'ico', textContent: '◉' }), 'Voice ', el('span', { className: 'live-tag', id: 'voice-live', textContent: 'ON', hidden: true }));
  openBtn.querySelector('.ico').setAttribute('aria-hidden', 'true');
  if (prBtn) prBtn.before(openBtn);
  else document.querySelector('nav.nav')?.append(openBtn);

  // ---------- the window ----------
  const dlg = el('dialog', { id: 'voice', className: 'wide' });
  dlg.setAttribute('aria-labelledby', 'vo-title');
  dlg.innerHTML = `
    <div class="dlg-head"><h2 id="vo-title">Voice</h2><button type="button" data-close aria-label="Close">✕</button></div>
    <p class="hint">Turns what you say into text as you say it, on this computer. No AI model and no key needed.</p>

    <label class="toggle vo-big"><input type="checkbox" data-on><span class="switch" aria-hidden="true"></span> <b>Listen to my microphone</b></label>
    <div class="vo-mic"><button type="button" data-start class="primary" hidden>Start listening</button><span class="vo-meter" aria-hidden="true"><i data-meter></i></span><span class="status" data-status>Microphone off.</span></div>
    <p class="error" data-error hidden></p>
    <div class="vo-text" data-text aria-live="off"></div>

    <details>
      <summary>Microphone and speed</summary>
      <div class="grid">
        <label>Microphone<select name="micId"><option value="">Computer's default</option></select></label>
        <label>Speech to text<select name="speechModel">
          <option value="auto">Automatic</option>
          <option value="fast-base">Fast (English), ~65 MB</option>
          <option value="fast-tiny">Fastest (English), less accurate, ~30 MB</option>
          <option value="base-multi">Any language, slower, ~80 MB</option>
          <option value="base">Whisper base (English), slower, ~80 MB</option>
          <option value="small">Whisper small (English), needs a good GPU, ~250 MB</option>
          <option value="tiny">Whisper tiny (English), ~40 MB</option>
        </select></label>
      </div>
      <div data-small-box hidden>
        <p id="vo-small-warning">Live transcription uses CPU and RAM. On a busy PC, your game may stutter or OBS may skip frames. Try it before going live. Turn it off to return to your previous speech model.</p>
        <label class="toggle"><input type="checkbox" name="useMoonshineSmall" aria-describedby="vo-small-warning"><span class="switch" aria-hidden="true"></span> Use Moonshine Small Streaming</label>
      </div>
      <p class="hint">Small Streaming needs the local Windows setup in the README. For other models the speech library (jsDelivr) and model (Hugging Face) download once, the first time. Use headphones if anything else talks out loud: game sound, friends, or donations read out by another app are heard as you, and could set off a voice action.</p>
    </details>

    <section class="vo-part" data-triggers hidden></section>
    <section class="vo-part" data-legacy>
      <h3>When I say…</h3>
      <label class="toggle"><input type="checkbox" data-actions-on><span class="switch" aria-hidden="true"></span> Voice actions on</label>
      <div class="vo-list" data-rules></div>
      <button type="button" data-new>+ New voice action</button>
      <form class="vo-form" data-form hidden></form>
      <details data-log-box><summary>What fired</summary><div class="vo-list" data-log></div></details>
    </section>

    <section class="vo-part">
      <h3>Transcript</h3>
      <label class="toggle"><input type="checkbox" data-save><span class="switch" aria-hidden="true"></span> Save what I say</label>
      <div data-save-box>
        <div class="vo-keep"><span>Keep it</span>
          <input type="number" data-keep-n min="1" max="9999" aria-label="How many">
          <select data-keep-unit aria-label="How long to keep it"><option value="1">minutes</option><option value="60">hours</option><option value="1440">days</option><option value="0">forever</option></select>
        </div>
        <div class="vo-confirm" data-keep-confirm hidden></div>
      </div>
      <p class="hint" data-save-note></p>
      <div class="vo-list" data-days></div>
    </section>

    <section class="vo-part">
      <h3>AI predictions</h3>
      <p class="hint">Separate, and off until you switch it on: the AI reads this text and chat, and runs Twitch Predictions by itself.</p>
      <button type="button" data-open-ai>Open AI Predictions</button>
    </section>`;
  document.body.append(dlg);
  const $ = (s) => dlg.querySelector(s);
  const field = (name) => dlg.querySelector(`[name="${name}"]`);
  const showError = (msg) => { $('[data-error]').hidden = !msg; $('[data-error]').textContent = msg || ''; };
  const fail = (e) => showError(e.message);

  let state = null; // { type: 'voice', active, settings, saving, listening, recent }
  let actions = null; // { on, rules, log, limits }
  let minecraft = null;
  let keys = [];

  // ---------- live text ----------
  let now = null; // the sentence being said
  function showText() {
    const box = $('[data-text]');
    if (actions?.blind) { box.replaceChildren(); return; }
    const near = box.scrollHeight - box.scrollTop - box.clientHeight < 30;
    const lines = (state?.recent ?? []).map((l) => el('p', {}, el('small', { textContent: clock(l.t) }), ` ${l.text}`));
    if (now) lines.push(el('p', { className: 'now' }, el('small', { textContent: clock(now.t) }), ` ${now.text}`));
    box.replaceChildren(...(lines.length ? lines : [el('p', { className: 'hint', textContent: state?.settings.on ? 'Say something.' : 'What you say shows up here.' })]));
    if (near) box.scrollTop = box.scrollHeight;
  }

  // ---------- settings ----------
  const save = (changes) => post('/api/voice/settings', changes).then((s) => { state = s; render(); showError(''); }).catch((e) => { render(); fail(e); });
  $('[data-on]').onchange = (e) => {
    if (e.target.checked) store.set(LISTENER_KEY, '1'); // this window becomes the one that listens
    save({ on: e.target.checked });
  };
  field('useMoonshineSmall').onchange = (e) => save({ useMoonshineSmall: e.target.checked });
  $('[data-start]').onclick = () => { store.set(LISTENER_KEY, '1'); if (state) mic.follow(state, true); };
  for (const name of ['micId', 'speechModel']) field(name).onchange = (e) => save({ [name]: e.target.value });

  function render() {
    if (!state) return;
    const s = state.settings;
    $('[data-small-box]').hidden = !state.streamOnly;
    field('useMoonshineSmall').checked = s.useMoonshineSmall;
    field('speechModel').disabled = state.streamOnly && s.useMoonshineSmall;
    $('[data-on]').checked = state.armed ?? s.on;
    document.getElementById('voice-live').hidden = !(state.streamOnly ? state.listening : s.on && state.active);
    if (![...field('micId').options].some((o) => o.value === s.micId)) field('micId').append(el('option', { value: s.micId, textContent: 'Saved microphone' }));
    for (const k of ['micId', 'speechModel']) if (document.activeElement !== field(k)) field(k).value = s[k];
    renderSaving();
    showText();
    mic.follow(state);
  }

  // ---------- saving ----------
  const keepText = (min) => {
    if (!min) return 'forever';
    const [n, unit] = min % 1440 === 0 ? [min / 1440, 'day'] : min % 60 === 0 ? [min / 60, 'hour'] : [min, 'minute'];
    return `${n} ${unit}${n === 1 ? '' : 's'}`;
  };
  function renderSaving() {
    const { save: on, keepMin } = state.saving;
    $('[data-save]').checked = on;
    const unit = !keepMin ? 0 : keepMin % 1440 === 0 ? 1440 : keepMin % 60 === 0 ? 60 : 1;
    if (!$('[data-save-box]').contains(document.activeElement)) {
      $('[data-keep-unit]').value = String(unit);
      $('[data-keep-n]').value = unit ? keepMin / unit : '';
    }
    $('[data-keep-n]').hidden = $('[data-keep-unit]').value === '0';
    $('[data-save-note]').textContent = on
      ? `Saved on this computer only${keepMin ? `, and deleted for good after ${keepText(keepMin)} (checked while the app is open)` : ', until you delete it'}.`
      : 'Off: what you say is kept in memory for 5 minutes and never written down.';
  }
  const saving = (changes) => post('/api/voice/saving', changes).then((s) => { state = s; $('[data-keep-confirm]').hidden = true; render(); loadDays(); }).catch(fail);
  $('[data-save]').onchange = (e) => saving({ save: e.target.checked });
  async function keepChanged() {
    const unit = Number($('[data-keep-unit]').value);
    const nBox = $('[data-keep-n]');
    nBox.hidden = unit === 0;
    if (unit && !(Number(nBox.value) >= 1)) nBox.value = unit === 1 ? 5 : unit === 60 ? 24 : 30;
    const keepMin = unit * Math.round(Number(nBox.value) || 0);
    const was = state.saving.keepMin;
    const box = $('[data-keep-confirm]');
    box.hidden = true;
    // A shorter time deletes older lines straight away: ask first when there are any.
    if (keepMin && (!was || keepMin < was)) {
      let days;
      try { ({ days } = await get('/api/voice/transcript')); } catch (e) { fail(e); document.activeElement?.blur(); return renderSaving(); }
      const oldest = Math.min(...days.map((d) => d.from));
      if (oldest < Date.now() - keepMin * 60000) {
        const yes = el('button', { type: 'button', className: 'danger', textContent: `Delete and keep ${keepText(keepMin)}` });
        const no = el('button', { type: 'button', textContent: 'Cancel' });
        yes.onclick = () => saving({ keepMin });
        no.onclick = () => { box.hidden = true; document.activeElement?.blur(); renderSaving(); };
        box.replaceChildren(el('p', { textContent: `Anything you said more than ${keepText(keepMin)} ago is deleted for good.` }), el('div', { className: 'row' }, no, yes));
        box.hidden = false;
        return;
      }
    }
    saving({ keepMin });
  }
  $('[data-keep-unit]').onchange = keepChanged;
  $('[data-keep-n]').onchange = keepChanged;

  async function loadDays() {
    try { showDays((await get('/api/voice/transcript')).days); } catch {}
  }
  function showDays(days) {
    $('[data-days]').replaceChildren(...days.map((d) => {
      const [y, m, day] = d.day.split('-').map(Number);
      const name = new Date(y, m - 1, day).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
      const del = armed('Delete', 'Delete for good?', () => post('/api/voice/transcript/delete', { day: d.day }).then((r) => showDays(r.days)).catch(fail));
      return el('div', { className: 'vo-item' },
        el('span', {}, el('b', { textContent: name }), ` ${clock(d.from)} to ${clock(d.to)}, ${d.lines.toLocaleString()} line${d.lines === 1 ? '' : 's'}`),
        el('a', { href: `/api/voice/transcript/file?day=${d.day}`, download: `transcript-${d.day}.txt`, textContent: 'Download' }), del);
    }));
  }
  /** A button that needs a second click. */
  function armed(text, sure, fn) {
    const b = el('button', { type: 'button', textContent: text });
    b.onclick = () => {
      if (b.classList.contains('confirming')) return fn();
      b.classList.add('confirming');
      b.textContent = sure;
      setTimeout(() => { b.classList.remove('confirming'); b.textContent = text; }, 4000);
    };
    return b;
  }

  // ---------- voice actions: the list ----------
  $('[data-actions-on]').onchange = (e) => post('/api/voice/actions/switch', { on: e.target.checked }).then(gotActions).catch(fail);
  function gotActions(a) { actions = a; renderActions(); }
  function renderActions() {
    if (!actions) return;
    dlg.classList.toggle('vo-blind', !!actions.blind);
    if (actions.blind) {
      now = onFinal = null;
      form.hidden = true;
      showText();
    }
    triggers.sync(actions.blind);
    $('[data-actions-on]').checked = actions.on;
    $('[data-rules]').replaceChildren(...(actions.rules.length
      ? actions.rules.map((r) => {
          const on = el('input', { type: 'checkbox', checked: r.enabled, ariaLabel: `Use “${r.phrases[0]}”` });
          on.onchange = () => post('/api/voice/actions/save', { ...r, enabled: on.checked }).then(gotActions).catch(fail);
          const edit = el('button', { type: 'button', textContent: 'Edit' });
          edit.onclick = () => openForm(r);
          return el('div', { className: 'vo-item' }, on, el('span', {}, el('b', { textContent: r.phrases.map((p) => `“${p}”`).join(' or ') }), ` ${r.does}`), edit,
            armed('Delete', 'Sure?', () => post('/api/voice/actions/delete', { id: r.id }).then(gotActions).catch(fail)));
        })
      : [el('p', { className: 'hint', textContent: 'None yet. For example: say “TNT” to spawn TNT, or “Minecraft” to open the game.' })]));
    $('[data-log]').replaceChildren(...(actions.log.length
      ? actions.log.map((l) => el('div', { className: `vo-item ${l.ok ? 'ok' : 'bad'}` }, el('small', { textContent: clock(l.t) }), el('span', {}, `“${l.said}” → ${l.what}${l.detail ? `. ${l.detail}` : ''}`)))
      : [el('p', { className: 'hint', textContent: 'Nothing yet.' })]));
  }

  // ---------- voice actions: the form ----------
  const form = $('[data-form]');
  const TYPES = [['minecraft', 'Run a Minecraft command'], ['open', 'Open a program or game'], ['key', 'Press a key'], ['predict', 'Start a prediction I wrote'], ['scene', 'Switch OBS scene'], ['mute', 'Mute or unmute in OBS'], ['counter', 'Change a counter'], ['say', 'Post in Twitch chat']];
  const PRESETS = [['Spawn TNT', 'summon tnt ~ ~3 ~ {fuse:60,Fuse:60}'], ['Spawn a creeper', 'summon creeper ~2 ~ ~2'], ['Lightning', 'summon lightning_bolt ~ ~ ~'], ['Give a diamond', 'give {player} diamond'], ['Make it night', 'time set night']];
  let onFinal = null; // "Hear me say it": takes the next thing you say

  function openForm(rule) {
    const a = rule?.action ?? { type: 'minecraft', how: 'type', command: PRESETS[0][1] };
    const phrases = el('input', { name: 'phrases', value: rule ? rule.phrases.join(', ') : '', placeholder: 'TNT', maxLength: 600, required: true });
    const hear = el('button', { type: 'button', textContent: 'Hear me say it' });
    const hearNote = el('p', { className: 'hint', textContent: 'Any of these will do, with commas between them. If it keeps mishearing you, press “Hear me say it” and say it: what it heard is added.' });
    hear.onclick = () => {
      if (!state?.listening) { hearNote.textContent = 'Switch on “Listen to my microphone” first.'; return; }
      hear.disabled = true;
      hear.textContent = 'Say it now…';
      const back = (note) => { onFinal = null; clearTimeout(timer); hear.disabled = false; hear.textContent = 'Hear me say it'; hearNote.textContent = note; };
      const timer = setTimeout(() => back("It didn't hear anything. Check the microphone."), 8000);
      onFinal = (text) => {
        const said = text.replace(/[,.!?"“”]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
        if (said.split(' ').length > 5) return back(`It heard a whole sentence: “${said}”. Try again with just the words.`);
        const have = phrases.value.split(',').map((p) => p.trim()).filter(Boolean);
        if (have.some((p) => p.toLowerCase() === said.toLowerCase())) return back(`It heard “${said}”, which is already there.`);
        phrases.value = [...have, said].join(', ');
        back(`It heard “${said}” and added it.`);
      };
    };
    const type = el('select', { name: 'type' }, ...TYPES.map(([v, t]) => el('option', { value: v, textContent: t })));
    type.value = a.type;
    const body = el('div');
    const wait = el('input', { name: 'waitSec', type: 'number', min: 0, max: 3600, value: rule?.waitSec ?? 0 });
    const err = el('p', { className: 'error', hidden: true });
    let read = () => ({});
    const show = () => {
      body.replaceChildren();
      read = FIELDS[type.value](body, type.value === a.type ? a : {});
      // "Minecraft" comes up a lot once you play it: don't open it again each time.
      if (!rule) wait.value = type.value === 'open' ? 300 : type.value === 'predict' ? 60 : 0;
    };
    type.onchange = show;
    const cancel = el('button', { type: 'button', textContent: 'Cancel' });
    cancel.onclick = () => { form.hidden = true; onFinal = null; };
    const test = el('button', { type: 'button', textContent: 'Save and test' });
    const submit = async (tryIt) => {
      err.hidden = true;
      try {
        const r = await post('/api/voice/actions/save', {
          id: rule?.id, enabled: rule?.enabled ?? true, phrases: phrases.value.split(','), waitSec: Number(wait.value) || 0, action: { type: type.value, ...read() },
        });
        rule = r.rule;
        gotActions(r);
        if (!tryIt) { form.hidden = true; return; }
        // Keys and typed commands need the game in front: time to switch to it.
        const needsGame = rule.action.type === 'key' || (rule.action.type === 'minecraft' && rule.action.how === 'type');
        test.disabled = true;
        if (needsGame) test.textContent = 'Switch to the game within five seconds';
        const t = await post('/api/voice/actions/test', { id: rule.id, delayMs: needsGame ? 5000 : 0 });
        gotActions(t);
        test.textContent = t.result.ok ? 'It worked. Test again' : 'Test again';
        if (!t.result.ok) throw new Error(t.result.detail);
      } catch (e) {
        err.textContent = e.message;
        err.hidden = false;
      } finally {
        test.disabled = false;
        if (/^Switch/.test(test.textContent)) test.textContent = 'Test again';
      }
    };
    test.onclick = () => submit(true);
    form.onsubmit = (e) => { e.preventDefault(); submit(false); };
    form.replaceChildren(
      el('label', {}, 'When I say', phrases), el('div', { className: 'vo-hear' }, hear), hearNote,
      el('label', {}, 'Do this', type), body,
      el('label', {}, 'Seconds before it can happen again', wait), err,
      el('div', { className: 'row' }, cancel, test, el('button', { type: 'submit', className: 'primary', textContent: 'Save' })));
    form.hidden = false;
    show();
    phrases.focus();
    form.scrollIntoView({ block: 'nearest' });
  }
  $('[data-new]').onclick = () => openForm(null);

  const pick = (label, value, options, empty) => {
    const sel = el('select', {}, ...(options.length ? [] : [el('option', { value: '', textContent: empty })]), ...options.map(([v, t]) => el('option', { value: v, textContent: t })));
    if (value && !options.some(([v]) => v === value)) sel.append(el('option', { value, textContent: value }));
    if (value) sel.value = value;
    return { sel, label: el('label', {}, label, sel) };
  };

  // Each draws its boxes and returns a function that reads them.
  const FIELDS = {
    minecraft(box, a) {
      const preset = el('select', {}, ...PRESETS.map(([t, c]) => el('option', { value: c, textContent: t })), el('option', { value: '', textContent: 'My own command' }));
      const command = el('input', { value: a.command ?? PRESETS[0][1], maxLength: 250, spellcheck: false });
      preset.value = PRESETS.some(([, c]) => c === command.value) ? command.value : '';
      preset.onchange = () => { if (preset.value) command.value = preset.value; else command.focus(); };
      const how = el('select', {}, el('option', { value: 'type', textContent: 'Typed into the game (single player, cheats on)' }), el('option', { value: 'server', textContent: 'Sent to my Java server (RCON)' }));
      how.value = a.how ?? (minecraft?.hasPassword ? 'server' : 'type');
      const note = el('p', { className: 'hint' });
      const server = el('div');
      const showHow = () => {
        server.replaceChildren();
        note.textContent = how.value === 'type'
          ? 'Java Edition. It opens chat with T, types the command and presses Enter, only while Minecraft is in front. The world needs cheats on.'
          : 'Works whatever window is in front. The server needs enable-rcon=true and an rcon.password in server.properties. RCON is not encrypted, so use it with a server on this computer or your own network.';
        if (how.value !== 'server') return;
        const f = (label, props) => { const i = el('input', props); server.append(el('label', {}, label, i)); return i; };
        const host = f('Server address', { value: minecraft?.host ?? '127.0.0.1' });
        const port = f('RCON port', { type: 'number', value: minecraft?.port ?? 25575 });
        const player = f('Your Minecraft name', { value: minecraft?.player ?? '', maxLength: 20 });
        const password = f('RCON password', { type: 'password', autocomplete: 'off', placeholder: minecraft?.hasPassword ? 'Saved. Type a new one to change it' : '' });
        const result = el('p', { className: 'status' });
        const btn = el('button', { type: 'button', textContent: 'Save and check the server' });
        btn.onclick = async () => {
          btn.disabled = true;
          result.textContent = 'Checking…';
          try {
            minecraft = await post('/api/voice/minecraft/save', { host: host.value, port: Number(port.value), player: player.value, password: password.value || undefined });
            password.value = '';
            result.textContent = `Connected. ${(await post('/api/voice/minecraft/test')).said}`;
          } catch (e) { result.textContent = e.message; }
          btn.disabled = false;
        };
        server.append(btn, result);
      };
      how.onchange = showHow;
      box.append(el('label', {}, 'What happens', preset), el('label', {}, 'Command', command), el('label', {}, 'How', how), note, server);
      showHow();
      return () => ({ how: how.value, command: command.value });
    },
    open(box, a) {
      const search = el('input', { type: 'search', placeholder: 'Type part of its name', ariaLabel: 'Find a program' });
      const sel = el('select', { size: 6, className: 'vo-programs', ariaLabel: 'Program or game' });
      const note = el('p', { className: 'hint', textContent: 'Looking for programs…' });
      let all = [];
      let picked = { id: a.id ?? '', name: a.name ?? '' };
      const fill = () => {
        const q = search.value.trim().toLowerCase();
        sel.replaceChildren(...all.filter((p) => p.name.toLowerCase().includes(q)).slice(0, 300).map((p) => el('option', { value: p.id, textContent: p.name })));
        sel.value = picked.id;
      };
      search.oninput = fill;
      sel.onchange = () => { const p = all.find((x) => x.id === sel.value); if (p) { picked = p; note.textContent = `Opens ${p.name}.`; } };
      get('/api/voice/programs').then((r) => { all = r.programs; note.textContent = picked.name ? `Opens ${picked.name}.` : all.length ? 'Pick one from the list.' : 'No programs found on this computer.'; fill(); }).catch((e) => { note.textContent = e.message; });
      box.append(el('label', {}, 'Program or game', search), sel, note);
      return () => picked;
    },
    key(box, a, strict = false) {
      const parts = String(a.combo ?? 'X').split('+');
      const key = pick('Key', parts.at(-1), keys.map((k) => [k, k]), 'X');
      const mods = ['Ctrl', 'Alt', 'Shift'].map((m) => el('input', { type: 'checkbox', value: m, checked: parts.slice(0, -1).includes(m) }));
      const hold = el('input', { type: 'number', min: 40, max: 5000, value: a.holdMs ?? 60 });
      if (strict) {
        const target = el('input', { value: a.window || '', placeholder: 'Process name without .exe', maxLength: 100 });
        box.append(key.label, el('div', { className: 'vo-mods' }, ...mods.map(m => el('label', { className: 'check' }, m, m.value))),
          el('label', {}, 'Hold (40–5000 ms)', hold), el('label', {}, 'Required foreground process on Windows', target),
          el('p', { className: 'hint' }, 'Use the exact process name. A focus mismatch stops the group. Check game rules before using macros.'));
        return () => ({ combo: [...mods.filter(m => m.checked).map(m => m.value), key.sel.value].join('+'), holdMs: Number(hold.value), window: target.value });
      }
      const list = el('datalist', { id: 'vo-windows' });
      const win = el('input', { value: a.window ?? '', maxLength: 100, placeholder: 'Any window' });
      win.setAttribute('list', 'vo-windows');
      get('/api/voice/windows').then((r) => list.replaceChildren(...r.windows.map((w) => el('option', { value: w })))).catch(() => {});
      box.append(key.label, el('div', { className: 'vo-mods' }, ...mods.map((m) => el('label', { className: 'check' }, m, m.value))),
        el('label', {}, 'Hold it for (milliseconds)', hold), el('label', {}, 'Only when this window is in front', win), list,
        el('p', { className: 'hint', textContent: 'Part of the window’s title is enough, like Minecraft. Left empty, the key goes to whatever is in front, even a chat box. A single letter is hard to hear: “press X” works better than “X”. Some online games’ anti-cheat treats pressed-for-you keys as cheating, so check the rules of games you play online.' }));
      return () => ({ combo: [...mods.filter((m) => m.checked).map((m) => m.value), key.sel.value].join('+'), holdMs: Number(hold.value), window: win.value });
    },
    predict(box, a) {
      const title = el('input', { value: a.title ?? '', maxLength: 45, placeholder: 'Will I beat this boss?' });
      const outcomes = el('input', { value: (a.outcomes ?? ['Yes', 'No']).join(', '), maxLength: 280 });
      const time = pick('Voting time', String(a.windowSeconds ?? 60), [['30', '30 seconds'], ['60', '1 minute'], ['120', '2 minutes'], ['300', '5 minutes']], '');
      box.append(el('label', {}, 'Question', title), el('label', {}, 'Answers, with commas between them', outcomes), time.label,
        el('p', { className: 'hint', textContent: 'The quickest way to start one: no AI, it opens as you say the words. You lock it and pick the winner in Predictions.' }));
      return () => ({ title: title.value, outcomes: outcomes.value.split(','), windowSeconds: Number(time.sel.value) });
    },
    scene: (box, a) => obsPick(box, a, 'scenes', 'Scene'),
    mute: (box, a) => obsPick(box, a, 'audio', 'Audio source'),
    counter(box, a) {
      const by = pick('Change', String(a.by ?? 1), [['1', 'Add 1'], ['-1', 'Take 1 away']], '');
      const slot = el('div');
      box.append(slot, by.label);
      let p = pick('Counter', a.id, a.id ? [[a.id, a.name || 'Counter']] : [], 'Loading…');
      slot.append(p.label);
      get('/api/counters').then((r) => { p = pick('Counter', a.id, r.counters.map((c) => [c.id, c.name]), 'No counters yet: make one in Commands'); slot.replaceChildren(p.label); }).catch((e) => slot.append(el('p', { className: 'error', textContent: e.message })));
      return () => ({ id: p.sel.value, name: p.sel.selectedOptions[0]?.textContent ?? '', by: Number(by.sel.value) });
    },
    say(box, a) {
      const message = el('input', { value: a.message ?? '', maxLength: 500, placeholder: 'GG everyone!' });
      box.append(el('label', {}, 'Message', message));
      return () => ({ message: message.value });
    },
  };
  function obsPick(box, a, list, label) {
    let p = pick(label, a.target, [], 'Loading…');
    box.append(p.label);
    get('/api/obs').then((r) => {
      const obs = r.state ?? r.obs ?? r;
      p = pick(label, a.target, (obs[list] ?? []).map((x) => [x.name, x.name]), 'Connect OBS in the OBS window first');
      box.replaceChildren(p.label);
    }).catch((e) => box.append(el('p', { className: 'error', textContent: e.message })));
    return () => ({ target: p.sel.value });
  }

  // ---------- the microphone and speech to text ----------
  const LISTENER_KEY = 'zzb.autopredict.listener'; // the name from when this was in AI Predictions
  // Kept through a reload, so the app knows it's still the same window.
  let clientId = '';
  try { clientId = sessionStorage.getItem('zzb.voice.client') || ''; } catch {}
  if (!clientId) clientId = Math.random().toString(36).slice(2, 12);
  try { sessionStorage.setItem('zzb.voice.client', clientId); } catch {}
  // The gated renderer is recreated when its permission expires. It still owns the same listener slot.
  if (window.zzbStreamListener === true) clientId = 'desktop-stream-listener';
  const MODELS = {
    'fast-tiny': 'onnx-community/moonshine-tiny-ONNX', 'fast-base': 'onnx-community/moonshine-base-ONNX',
    tiny: 'onnx-community/whisper-tiny.en', base: 'onnx-community/whisper-base.en', small: 'onnx-community/whisper-small.en', 'base-multi': 'onnx-community/whisper-base',
  };
  /** Slower than this and reading half sentences only gets in the way of whole ones (ms). */
  const LIVE_MS = 500;
  let challengeRunning = false;

  const mic = (() => {
    // Everything one start() made, so a stop (or a newer start) can clean up exactly that.
    let cur = null; // { id, ctx, stream, worker, release, beat }
    let runId = 0;
    let hold = false; // waiting for a click, or it failed: don't retry on every update
    let want = null; // { micId, model }
    let unplugged = false; // it stopped by itself: start again when a microphone shows up
    const micStatus = (t) => { $('[data-status]').textContent = t; };
    const isRunning = () => cur !== null;

    async function hasGpu() {
      try { return Boolean(navigator.gpu && (await navigator.gpu.requestAdapter())); } catch { return false; }
    }

    function cleanup(r) {
      // A cancelled start can finish after a newer microphone has taken over.
      if (cur === r) {
        cur = null;
        window.zzbDesktop?.setVoiceActive?.(false);
      }
      clearInterval(r.beat);
      r.stream?.getTracks().forEach((t) => t.stop());
      r.ctx?.close().catch(() => {});
      r.worker?.terminate();
      if (r.native) { r.native = false; window.moonshine('stop').catch(() => {}); }
      r.release?.();
    }

    function stop(reason = 'Microphone off.', failed = false) {
      runId++; // any start() still on its way sees this and cleans up after itself
      if (cur) {
        if (cur.beat || failed) post('/api/voice/heard', { clientId, bye: true, failed }).catch(() => {});
        cleanup(cur);
      }
      now = null;
      $('[data-meter]').style.width = '0';
      $('[data-start]').hidden = true;
      micStatus(reason);
    }

    function needClick() {
      stop('Click Start listening to turn the microphone on.');
      hold = true;
      $('[data-start]').hidden = false;
    }

    // Follows the sound and cuts it into sentences. onSound(audio, stage, startedAt, number) gets the
    // sentence so far every 0.3 s ('talking'), after 0.2 s of quiet ('pause') and when it is over ('final').
    function chunker(rate, onSound) {
      const FRAME = rate / 10; // 100 ms
      let frame = [];
      let frameLen = 0;
      let floor = 0.004;
      let hum = 0; // steady sound in the background (a fan, the game), when there is some
      let unbroken = 0; // frames of "talking" in a row, and the quietest of them
      let lowest = Infinity;
      let before = []; // the last 0.3 s before you spoke, so the first letter isn't cut off
      let parts = [];
      let speech = 0;
      let quiet = 0;
      let startedAt = 0;
      let beganInChallenge = false;
      let count = 0;
      let saidMore = true; // something was said after the last 'pause'
      const join = () => {
        const all = new Float32Array(parts.reduce((a, p) => a + p.length, 0));
        let k = 0;
        for (const p of parts) { all.set(p, k); k += p.length; }
        return all;
      };
      return (samples) => {
        frame.push(samples);
        frameLen += samples.length;
        if (frameLen < FRAME) return;
        const f = new Float32Array(frameLen);
        let o = 0;
        for (const s of frame) { f.set(s, o); o += s.length; }
        frame = [];
        frameLen = 0;
        let sum = 0;
        for (let i = 0; i < f.length; i++) sum += f[i] * f[i];
        const rms = Math.sqrt(sum / f.length);
        $('[data-meter]').style.width = `${Math.min(100, Math.round(rms * 600))}%`;
        const talking = rms > Math.max(0.012, hum ? hum * 1.6 : floor * 3);
        if (!talking) {
          if (hum) {
            hum = hum * 0.95 + rms * 0.05;
            if (hum < 0.008) { floor = Math.min(floor, hum); hum = 0; } // it stopped
          } else floor = floor * 0.95 + rms * 0.05;
          unbroken = 0;
          lowest = Infinity;
        } else {
          // Nobody talks for 8 seconds without a gap: that is background sound. Talking has to be louder.
          lowest = Math.min(lowest, rms);
          if (++unbroken >= 80) {
            hum = Math.max(hum, lowest);
            unbroken = 0;
            lowest = Infinity;
          }
        }
        if (!parts.length) {
          if (!talking) { before = [...before, f].slice(-3); return; }
          startedAt = Date.now() - 100;
          beganInChallenge = challengeRunning;
          parts = before;
          before = [];
          speech = 0;
          quiet = 0;
          count++;
        }
        parts.push(f);
        if (talking) { speech++; quiet = 0; saidMore = true; } else quiet++;
        // Keep two quiet frames after the pause preview during a challenge, so
        // a brief break between words still belongs to the same sentence.
        const endAfter = parts.length > 40 ? 2 : beganInChallenge && challengeRunning ? 4 : 5;
        const over = quiet >= endAfter || parts.length >= 100;
        if (over) {
          if (speech >= 2) onSound(join(), 'final', startedAt, count, !saidMore);
          before = quiet ? parts.slice(-Math.min(quiet, 3)) : []; // quiet only: a word in both sentences would count twice
          parts = [];
        } else if (speech >= 2 && quiet === 2) { saidMore = false; onSound(join(), 'pause', startedAt, count); }
        else if (talking && speech >= 3 && speech % 3 === 0) onSound(join(), 'talking', startedAt, count);
      };
    }

    // Each sample crosses IPC exactly once. Bound backlog and discard late replies on stop.
    function smallStream(gone, send, fail) {
      let block = new Float32Array(1280), used = 0, origin, busy = false;
      const queue = [];
      async function pump() {
        if (busy) return;
        busy = true;
        try {
          while (queue.length && !gone()) {
            const events = await window.moonshine('audio', queue.shift());
            if (gone()) return;
            if (!events) return fail();
            for (const line of events) {
              if (gone()) return;
              await send(line.text, { ...line, at: origin + line.offset });
            }
          }
        } catch { if (!gone()) fail(); }
        finally { busy = false; }
      }
      return samples => {
        if (gone()) return;
        origin ??= Date.now() - samples.length / 16;
        for (let i = 0; i < samples.length;) {
          const n = Math.min(samples.length - i, block.length - used);
          block.set(samples.subarray(i, i + n), used);
          used += n;
          i += n;
          if (used === block.length) {
            if (queue.length >= 12) return fail();
            queue.push(block);
            block = new Float32Array(1280);
            used = 0;
            pump();
          }
        }
      };
    }

    async function start(fromClick = false) {
      if (fromClick) hold = false;
      if (cur || !want) return;
      if (!navigator.mediaDevices?.getUserMedia) return micStatus('This browser has no microphone access.');
      const r = { id: ++runId };
      cur = r;
      const gone = () => r.id !== runId; // stopped, or a newer start took over
      const quit = () => cleanup(r);
      try {
        window.zzbDesktop?.setVoiceActive?.(true);
        // Made first, while a click still counts: browsers only start sound right after one.
        r.ctx = new AudioContext({ sampleRate: 16000 });
        r.ctx.resume().catch(() => {});
        // Only one window per browser listens (two windows would hear the same words twice).
        if (navigator.locks) {
          const tryLock = () => new Promise((resolve) => {
            navigator.locks.request('zzb-autopredict-mic', { ifAvailable: true }, (lock) => {
              if (!lock) { resolve(false); return; }
              resolve(true);
              return new Promise((done) => { r.release = done; });
            });
          });
          // Right after a switch to another microphone, the old turn is only just being given up.
          let got = await tryLock();
          for (let i = 0; i < 8 && !got && !gone(); i++) {
            await new Promise((res) => setTimeout(res, 150));
            got = await tryLock();
          }
          if (gone()) return quit();
          if (!got) {
            quit();
            hold = true; // don't ask again on every update; Start listening tries again
            $('[data-start]').hidden = false;
            return micStatus('Another window of the app is listening. Close it, or click Start listening here once it stops.');
          }
        }
        // Without a recent click the browser keeps sound paused; ask for one instead of waiting.
        await Promise.race([r.ctx.resume(), new Promise((res) => setTimeout(res, 400))]).catch(() => {});
        if (gone()) return quit();
        if (r.ctx.state !== 'running') { quit(); return needClick(); }
        if (want.model === 'moonshine-small') {
          if (!window.zzbStreamListener || !window.moonshine || r.ctx.sampleRate !== 16000) {
            throw new Error('Small Streaming requires the desktop stream listener at 16 kHz.');
          }
          r.native = true;
          if (!await window.moonshine('start')) throw new Error('Check the local Small Streaming setup.');
          if (gone()) return quit();
        }
        micStatus('Asking for the microphone…');
        r.stream = await navigator.mediaDevices.getUserMedia({
          audio: { deviceId: want.micId ? { exact: want.micId } : undefined, channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        if (gone()) return quit();
        unplugged = false;
        r.stream.getAudioTracks()[0]?.addEventListener('ended', () => {
          if (gone()) return;
          stop('The microphone stopped (unplugged?). Plug it back in, or pick another one and click Start listening.');
          hold = true;
          unplugged = true;
          $('[data-start]').hidden = false;
          listMics();
        });
        listMics();
        const label = r.stream.getAudioTracks()[0]?.label || 'microphone';
        const listeningTo = (ms) => micStatus(`Listening to ${label}${ms ? ` · words ready in ${(ms / 1000).toFixed(2)} s` : ''}${ms > LIVE_MS ? ', too slow to react mid-sentence' : ''}`);
        const session = Date.now().toString(36);
        const send = (text, j) => post('/api/voice/heard', { clientId, sentence: session + '-' + j.number, text, stage: j.stage, spokenAt: j.at })
          .then((a) => { if (!a.accepted && !gone() && state?.settings.on) micStatus('Another window of the app is listening.'); }).catch(() => {});
        let feed;
        if (r.native) {
          feed = smallStream(gone, send, () => {
            hold = true;
            stop('Small Streaming stopped.', true);
          });
        } else {
          const key = want.model === 'auto' ? (/^en\b/i.test(navigator.language) ? 'fast-base' : 'base-multi') : want.model;
          const fast = key.startsWith('fast-');
          // The fast ones are quick on the processor, which leaves the graphics card to the game.
          const gpu = !fast && (await hasGpu());
          if (gone()) return quit();
          r.worker = new Worker('/stt-worker.js', { type: 'module' });
          const ready = new Promise((resolve, reject) => {
            r.worker.onmessage = (e) => {
              const m = e.data;
              if (m.type === 'progress') micStatus(`Downloading the speech model (once): ${m.percent}%`);
              else if (m.type === 'note') micStatus(m.message);
              else if (m.type === 'ready') resolve(m.device);
              else if (m.type === 'error') reject(new Error(m.message));
            };
            r.worker.onerror = (e) => reject(new Error(e.message || 'The speech worker stopped.'));
          });
          micStatus('Loading the speech model…');
          r.worker.postMessage({ type: 'load', model: MODELS[key], device: gpu ? 'webgpu' : 'wasm' });
          const dev = await ready;
          if (gone()) return quit();

          let speed = fast ? 100 : dev === 'webgpu' ? 200 : 2000; // until measured (ms)
          let job = null; // what the worker is on
          let id = 0;
          let finals = []; // whole sentences waiting; never skipped unless far behind
          let partial = null; // only the newest half sentence is worth reading
          const next = () => {
            if (job || gone()) return;
            job = finals.shift() ?? partial;
            if (!job) return;
            if (job === partial) partial = null;
            const copy = job.audio;
            // A word said alone is also compared with the sound of your voice actions (not while half said).
            const phrases = job.stage !== 'talking' && actions?.on ? actions.rules.filter((a) => a.enabled).flatMap((a) => a.phrases) : [];
            r.worker.postMessage({ type: 'audio', id: ++id, audio: copy, fast, phrases, multilingual: key === 'base-multi' }, [copy.buffer]);
          };
          let paused = null; // { pause, text }: the sentence as read at its last pause
          let pause = 0; // counts them, so an older one is never taken for the last
          r.worker.onmessage = (e) => {
            const m = e.data;
            const j = job;
            job = null;
            if (m.type === 'text' && j && !gone()) {
              speed = speed * 0.7 + m.ms * 0.3;
              if (j.stage === 'pause') paused = { pause: j.pause, text: m.text };
              if (j.ended) j.stage = 'final'; // it was over before it was read
              if (m.text) send(m.text, j);
              listeningTo(m.ms);
            } else if (m.type === 'error') micStatus(`Speech problem: ${m.message}`);
            next();
          };
          const onSound = (audio, stage, at, number, sameAsPause) => {
            if (stage === 'pause') pause++;
            const j = { audio, stage, at, number, pause };
            if (stage === 'final') {
              partial = null;
              // Nothing was said since the pause, so it is already read (or being read): no second wait.
              if (sameAsPause && job?.stage === 'pause' && job.pause === pause) { job.ended = true; return; }
              if (sameAsPause && paused?.pause === pause) { if (paused.text) send(paused.text, j); return; }
              finals.push(j);
              if (finals.length > 3) finals.shift(); // falling behind: drop the oldest
            } else {
              if (speed > LIVE_MS) return;
              partial = j;
            }
            next();
          };

          feed = chunker(r.ctx.sampleRate, onSound);
        }

        // Use a same-origin module so Voice works with script-src 'self'.
        await r.ctx.audioWorklet.addModule('/voice-worklet.js');
        if (gone()) return quit();
        let src;
        try {
          src = r.ctx.createMediaStreamSource(r.stream);
        } catch (err) {
          if (err.name === 'NotSupportedError') throw new Error('this browser can\'t record at the rate speech to text needs. Use the desktop app, Chrome or Edge.');
          throw err;
        }
        const tap = new AudioWorkletNode(r.ctx, 'zzb-tap');
        tap.port.onmessage = (e) => feed(e.data);
        src.connect(tap);
        $('[data-start]').hidden = true;
        listeningTo(0);
        const beat = () => post('/api/voice/heard', { clientId }).catch(() => {});
        beat();
        r.beat = setInterval(beat, 15000);
        if (fromClick) store.set(LISTENER_KEY, '1');
      } catch (err) {
        if (gone()) return quit();
        const msg = err.name === 'NotAllowedError'
          ? 'The microphone is blocked. Allow it for this app (in the browser bar, or in your computer\'s privacy settings), then click Start listening.'
          : err.name === 'NotFoundError' || err.name === 'OverconstrainedError'
            ? 'That microphone is not plugged in. Pick another one.'
            : `Could not start listening: ${err.message}`;
        stop(msg, want?.model === 'moonshine-small');
        hold = true;
        $('[data-start]').hidden = false;
      }
    }

    async function listMics() {
      try {
        const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications');
        const sel = field('micId');
        const current = state?.settings.micId ?? '';
        sel.replaceChildren(el('option', { value: '', textContent: "Computer's default" }),
          ...devices.map((d, i) => el('option', { value: d.deviceId, textContent: d.label || `Microphone ${i + 1}` })));
        if (current && !devices.some((d) => d.deviceId === current)) sel.append(el('option', { value: current, textContent: 'Saved microphone (not plugged in)' }));
        sel.value = current;
      } catch {}
    }

    /** Starts, stops or restarts to match the settings. Off switches stop it at once. */
    function follow(st, click = false) {
      const s = st.settings;
      if (click) hold = false;
      const here = window.zzbStreamListener === true || store.get(LISTENER_KEY) === '1';
      const on = st.active && s.on && here;
      const next = on ? { micId: s.micId, model: s.speechModel } : null;
      const changed = JSON.stringify(next) !== JSON.stringify(want);
      want = next;
      if (!on) {
        if (isRunning() || changed) stop();
        if (st.streamOnly && st.armed) {
          $('[data-start]').hidden = true;
          micStatus(st.speechFailed ? 'Small Streaming stopped. Check the local setup and switch Voice off and on, or turn off Small Streaming.' : st.listening ? 'Listening on stream.' : 'Microphone off. Waiting for OBS and a live channel.');
          return;
        }
        const ask = st.active && s.on && !here;
        $('[data-start]').hidden = !ask;
        micStatus(ask ? (st.listening ? 'Listening in another window.' : 'Click Start listening to use the microphone in this window.') : 'Microphone off.');
        return;
      }
      if (changed) hold = false;
      if (changed && isRunning()) stop('Switching…');
      if (!isRunning() && !hold) start(click);
    }

    navigator.mediaDevices?.addEventListener?.('devicechange', async () => {
      await listMics();
      if (!unplugged || isRunning() || !want) return;
      const there = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === 'audioinput');
      if (!there.some((d) => !want?.micId || d.deviceId === want.micId)) return;
      hold = false;
      start();
    });
    return { stop, follow, listMics };
  })();

  if (window.zzbStreamListener === true) {
    window.onStreamPermission((settings) => {
      state = { active: true, settings };
      mic.follow(state);
    });
    return;
  }

  // ---------- open / close, live updates ----------
  const triggers = window.voiceTriggers({ dlg, root: $('[data-triggers]'), el, get, post, pick, armed, clock, TYPES, FIELDS });
  async function load() {
    const r = await get('/api/voice');
    state = r.voice;
    actions = r.actions;
    minecraft = r.minecraft;
    keys = r.keys;
    triggers.refresh();
    render();
    renderActions();
  }
  openBtn.onclick = () => {
    showError('');
    dlg.showModal();
    load().catch(fail);
    loadDays();
    mic.listMics();
  };
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  $('[data-open-ai]').onclick = () => {
    const ai = document.getElementById('open-auto-predictions');
    if (ai && getComputedStyle(ai).display !== 'none') ai.click();
    else showError('AI auto-Predictions is switched off in this profile. Switch it on in Profile → Features….');
  };

  window.addEventListener('zzb-disconnected', () => { challengeRunning = false; });
  window.addEventListener('zzb-event', (e) => {
    const ev = e.detail;
    if (ev?.type === 'forbidden-state') {
      challengeRunning = ev.running === true;
    } else if (ev?.type === 'profile') {
      challengeRunning = false;
    } else if (ev?.type === 'voice') {
      if (!ev.listening) challengeRunning = false;
      state = ev;
      render();
    } else if (ev?.type === 'voice-line' && state) {
      now = ev.stage === 'final' ? null : { t: ev.t, text: ev.text };
      if (ev.stage === 'final') {
        state.recent = [...state.recent, { t: ev.t, text: ev.text }].slice(-60);
        onFinal?.(ev.text);
      }
      if (dlg.open) showText();
    } else if (ev?.type === 'voice-actions') {
      gotActions(ev);
    }
  });
})();
