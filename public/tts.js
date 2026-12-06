// TTS window: pick the chat command and the channel point reward that read messages
// out loud, the voice, and the rules. Every change saves on its own and is used at once.
// Builds its own sidebar button and window, like the other windows.
(() => {
  if (new URLSearchParams(location.search).has('overlay')) return;

  const el = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids.filter((k) => k != null && k !== ''));
    return n;
  };
  const post = async (path, body = {}) => {
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
    return data;
  };
  const fmtTime = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  let state = null;
  let log = [];
  let rewards = null; // null = not loaded
  let rewardsError = '';
  let voices = [];
  let twitchAuth = null;

  // ---------- sidebar button ----------
  document.head.append(el('link', { rel: 'stylesheet', href: '/tts.css' }));
  const anchor = document.getElementById('open-commands') || document.querySelector('#sidebar .nav-item.active');
  const openBtn = el('button', { type: 'button', id: 'open-tts', className: (anchor?.className ?? 'nav-item').replace(' active', '') });
  if (anchor?.querySelector('.ico')) openBtn.append(el('span', { className: 'ico', textContent: '🔊' }));
  openBtn.append('TTS', el('span', { id: 'tts-tag', className: 'live-tag tts-tag', hidden: true }));
  if (anchor) anchor.after(openBtn);
  else document.body.prepend(openBtn);

  // ---------- window ----------
  const dlg = el('dialog', { id: 'tts', className: 'wide tts-dlg' });
  dlg.setAttribute('aria-labelledby', 'tts-title');
  dlg.innerHTML = `
    <div class="dlg-head">
      <h2 id="tts-title">Text to speech</h2>
      <button type="button" data-close aria-label="Close">✕</button>
    </div>
    <div class="tts-scroll">
      <div class="tts-top">
        <label class="toggle big"><input type="checkbox" id="tts-enabled"><span class="switch" aria-hidden="true"></span> <b>TTS on</b></label>
        <div class="tts-now" id="tts-now"></div>
        <div class="tts-actions">
          <button type="button" id="tts-skip">Skip</button>
          <button type="button" id="tts-stop" class="danger">Stop all</button>
        </div>
      </div>
      <ol class="tts-queue" id="tts-queue"></ol>

      <section class="tts-card">
        <header><label class="toggle"><input type="checkbox" id="tts-cmd-on"><span class="switch" aria-hidden="true"></span> <h3>Chat command</h3></label></header>
        <div class="tts-grid">
          <label>Command
            <input id="tts-trigger" autocomplete="off" spellcheck="false" placeholder="!tts">
          </label>
          <label>Who can use it
            <select id="tts-perm">
              <option value="everyone">Everyone</option>
              <option value="subs">Subs, members, VIPs and mods</option>
              <option value="mods">Mods</option>
              <option value="streamer">Only me</option>
            </select>
          </label>
          <label>Wait per viewer
            <select id="tts-cooldown">
              <option value="0">No wait</option>
              <option value="15">15 seconds</option>
              <option value="30">30 seconds</option>
              <option value="60">1 minute</option>
              <option value="120">2 minutes</option>
              <option value="300">5 minutes</option>
              <option value="600">10 minutes</option>
            </select>
          </label>
          <div class="tts-plats" role="group" aria-label="Platforms">
            <span class="lbl">Platforms</span>
            <label class="chk"><input type="checkbox" id="tts-p-twitch"> Twitch</label>
            <label class="chk"><input type="checkbox" id="tts-p-youtube"> YouTube</label>
          </div>
        </div>
        <p class="hint" id="tts-cmd-hint"></p>
      </section>

      <section class="tts-card">
        <header><label class="toggle"><input type="checkbox" id="tts-rw-on"><span class="switch" aria-hidden="true"></span> <h3>Channel point reward</h3></label></header>
        <div class="tts-reward-row">
          <select id="tts-reward" aria-label="Reward"></select>
          <button type="button" id="tts-reward-refresh" title="Reload your rewards from Twitch">↻</button>
          <button type="button" id="tts-capture">Use the next one redeemed</button>
        </div>
        <p class="hint" id="tts-reward-hint"></p>
      </section>

      <section class="tts-card">
        <header><h3>Voice</h3></header>
        <div class="tts-grid">
          <label>Voice
            <select id="tts-voice"></select>
          </label>
          <label>Speed <span class="val" id="tts-speed-val"></span>
            <input type="range" id="tts-speed" min="-5" max="5" step="1">
          </label>
          <label>Volume <span class="val" id="tts-volume-val"></span>
            <input type="range" id="tts-volume" min="0" max="100" step="5">
          </label>
        </div>
        <div class="tts-test">
          <input id="tts-test-text" placeholder="Type something to hear it" autocomplete="off">
          <button type="button" id="tts-test" class="primary">Test</button>
        </div>
        <p class="hint" id="tts-engine"></p>
      </section>

      <details class="tts-card">
        <summary><h3>Rules</h3></summary>
        <div class="tts-grid">
          <label>How it's read
            <input id="tts-template" autocomplete="off" placeholder="{user} says {message}">
          </label>
          <label>Longest message
            <select id="tts-maxchars">
              <option value="80">80 characters</option>
              <option value="150">150 characters</option>
              <option value="200">200 characters</option>
              <option value="300">300 characters</option>
              <option value="500">500 characters</option>
            </select>
          </label>
          <label>Most waiting at once
            <select id="tts-maxqueue">
              <option value="3">3</option>
              <option value="5">5</option>
              <option value="10">10</option>
              <option value="20">20</option>
              <option value="50">50</option>
            </select>
          </label>
        </div>
        <label class="chk"><input type="checkbox" id="tts-links"> Leave out links</label>
        <label class="chk"><input type="checkbox" id="tts-emotes"> Read emote names</label>
        <label>Never read messages with these words <span class="hint">(one per line or comma)</span>
          <textarea id="tts-blocked" rows="3" spellcheck="false"></textarea>
        </label>
        <p class="hint">Mods can type <code>!ttsskip</code> to skip the current message or <code>!ttsstop</code> to stop and clear the queue.</p>
      </details>

      <section class="tts-card">
        <header><h3>Recent</h3></header>
        <ol class="tts-log" id="tts-log"></ol>
      </section>
    </div>
    <p class="error" id="tts-error" hidden></p>
    <p class="tts-saved" id="tts-saved" aria-live="polite"></p>`;
  document.body.append(dlg);

  const $ = (id) => dlg.querySelector(`#${id}`);
  const errorBox = $('tts-error');
  const showError = (msg) => {
    errorBox.textContent = msg || '';
    errorBox.hidden = !msg;
  };
  let savedTimer;
  const flashSaved = (text = 'Saved') => {
    const s = $('tts-saved');
    s.textContent = text;
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => (s.textContent = ''), 1500);
  };

  // ---------- saving: every change goes straight to the app ----------
  async function save(patch) {
    try {
      showError('');
      const data = await post('/api/tts/save', patch);
      state = data.state;
      render();
      flashSaved();
    } catch (err) {
      showError(err.message);
      render(); // put the field back to what is saved
    }
  }
  const saveCommand = (part) => save({ command: part });

  $('tts-enabled').onchange = (e) => save({ enabled: e.target.checked });
  $('tts-cmd-on').onchange = (e) => saveCommand({ enabled: e.target.checked });
  $('tts-rw-on').onchange = (e) => save({ reward: { enabled: e.target.checked } });
  $('tts-perm').onchange = (e) => saveCommand({ permission: e.target.value });
  $('tts-cooldown').onchange = (e) => saveCommand({ cooldownSeconds: Number(e.target.value) });
  for (const p of ['twitch', 'youtube']) {
    $(`tts-p-${p}`).onchange = () =>
      saveCommand({ platforms: ['twitch', 'youtube'].filter((x) => $(`tts-p-${x}`).checked) });
  }
  // Text fields save when you press Enter or leave the field.
  const onCommit = (input, fn) => {
    input.addEventListener('change', () => fn(input.value));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && input.tagName !== 'TEXTAREA') {
        e.preventDefault();
        input.blur();
      }
    });
  };
  onCommit($('tts-trigger'), (v) => saveCommand({ trigger: v }));
  onCommit($('tts-template'), (v) => save({ template: v }));
  onCommit($('tts-blocked'), (v) => save({ blocked: v }));
  $('tts-maxchars').onchange = (e) => save({ maxChars: Number(e.target.value) });
  $('tts-maxqueue').onchange = (e) => save({ maxQueue: Number(e.target.value) });
  $('tts-links').onchange = (e) => save({ skipLinks: e.target.checked });
  $('tts-emotes').onchange = (e) => save({ readEmotes: e.target.checked });
  $('tts-voice').onchange = (e) => save({ voice: e.target.value });
  for (const [id, key] of [['tts-speed', 'speed'], ['tts-volume', 'volume']]) {
    $(id).oninput = () => renderSliders();
    $(id).onchange = (e) => save({ [key]: Number(e.target.value) });
  }

  $('tts-reward').onchange = (e) => {
    const v = e.target.value;
    if (v === '__keep') return;
    const r = (rewards || []).find((x) => x.id === v);
    save({ reward: { id: v, title: r ? r.title : '', enabled: v ? true : state.settings.reward.enabled } });
  };
  $('tts-reward-refresh').onclick = () => loadRewards(true);
  $('tts-capture').onclick = () =>
    post('/api/tts/capture', { on: !state?.capturing }).then((d) => { state = d.state; render(); }).catch((e) => showError(e.message));

  $('tts-skip').onclick = () => post('/api/tts/skip').catch((e) => showError(e.message));
  $('tts-stop').onclick = () => post('/api/tts/stop').catch((e) => showError(e.message));
  const runTest = () => post('/api/tts/test', { text: $('tts-test-text').value }).catch((e) => showError(e.message));
  $('tts-test').onclick = runTest;
  $('tts-test-text').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runTest();
  });
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) dlg.close();
  });

  openBtn.onclick = async () => {
    dlg.showModal();
    showError('');
    try {
      const data = await fetch('/api/tts').then((r) => r.json());
      state = data.state;
      log = data.log;
      render();
    } catch (err) {
      showError(`The app is not answering: ${err.message}`);
    }
    if (!voices.length) loadVoices();
    if (rewards === null) loadRewards();
  };

  async function loadVoices() {
    try {
      voices = (await fetch('/api/tts/voices').then((r) => r.json())).voices || [];
    } catch {
      voices = [];
    }
    render();
  }

  async function loadRewards(clicked) {
    rewardsError = '';
    try {
      const r = await fetch('/api/tts/rewards');
      const data = await r.json();
      if (!r.ok) throw new Error(data.error);
      rewards = data.rewards;
      if (clicked) flashSaved(`${rewards.length} reward${rewards.length === 1 ? '' : 's'} loaded`);
    } catch (err) {
      rewards = [];
      rewardsError = err.message;
    }
    render();
  }

  async function connectTwitch() {
    try {
      twitchAuth = await post('/api/twitch/login');
      if (twitchAuth.verificationUri) window.open(twitchAuth.verificationUri, '_blank', 'noopener');
      render();
    } catch (err) {
      showError(err.message);
    }
  }

  // ---------- drawing ----------
  const setIfIdle = (input, value) => {
    if (document.activeElement !== input) input.value = value;
  };

  function renderSliders() {
    const sp = Number($('tts-speed').value);
    $('tts-speed-val').textContent = sp === 0 ? 'normal' : sp > 0 ? `+${sp}` : String(sp);
    $('tts-volume-val').textContent = `${$('tts-volume').value}%`;
  }

  function renderTag() {
    const tag = document.getElementById('tts-tag');
    if (!state) return;
    const n = state.queue.length + (state.speaking ? 1 : 0);
    tag.hidden = state.settings.enabled && n === 0;
    tag.classList.toggle('off', !state.settings.enabled);
    tag.textContent = !state.settings.enabled ? 'OFF' : String(n);
  }

  function itemLine(item, removable) {
    const li = el('li', { className: `tts-item ${item.platform}` },
      el('span', { className: `src ${item.platform}`, textContent: item.platform === 'twitch' ? 'T' : 'Y' }),
      el('b', { textContent: item.user }),
      el('span', { className: 'tts-via', textContent: item.source === 'reward' ? ' (reward)' : item.source === 'test' ? ' (test)' : '' }),
      el('span', { className: 'tts-text', textContent: item.text }),
    );
    if (removable) {
      const x = el('button', { type: 'button', className: 'tts-x', textContent: '✕', title: "Don't read this one" });
      x.onclick = () => post('/api/tts/remove', { id: item.id }).catch((e) => showError(e.message));
      li.append(x);
    }
    return li;
  }

  const RESULT = {
    queued: 'read', cooldown: 'waiting', 'not-allowed': 'not allowed', blocked: 'blocked', empty: 'nothing to read',
    off: 'TTS off', 'queue-full': 'queue full', skipped: 'mod', captured: 'reward picked',
  };

  function render() {
    renderTag();
    if (!state || !dlg.open) return;
    const s = state.settings;

    $('tts-enabled').checked = s.enabled;
    dlg.classList.toggle('is-off', !s.enabled);
    $('tts-now').replaceChildren(
      state.speaking
        ? el('span', {}, '🔊 ', el('b', { textContent: state.speaking.user }), ' ', el('span', { className: 'tts-text', textContent: state.speaking.text }))
        : el('span', { className: 'hint', textContent: s.enabled ? 'Quiet. Waiting for chat.' : 'Switched off: nothing is read.' }),
    );
    $('tts-skip').disabled = !state.speaking;
    $('tts-stop').disabled = !state.speaking && !state.queue.length;
    $('tts-queue').replaceChildren(...state.queue.map((q) => itemLine(q, true)));

    // command
    $('tts-cmd-on').checked = s.command.enabled;
    setIfIdle($('tts-trigger'), s.command.trigger);
    $('tts-perm').value = s.command.permission;
    const cd = $('tts-cooldown');
    if (![...cd.options].some((o) => Number(o.value) === s.command.cooldownSeconds)) {
      cd.append(el('option', { value: String(s.command.cooldownSeconds), textContent: `${s.command.cooldownSeconds} seconds` }));
    }
    cd.value = String(s.command.cooldownSeconds);
    $('tts-p-twitch').checked = s.command.platforms.includes('twitch');
    $('tts-p-youtube').checked = s.command.platforms.includes('youtube');
    $('tts-cmd-hint').textContent = s.command.enabled
      ? `Viewers type ${s.command.trigger} and their message, e.g. "${s.command.trigger} hello chat".`
      : 'The command is off.';

    // reward
    $('tts-rw-on').checked = s.reward.enabled;
    const sel = $('tts-reward');
    const opts = [el('option', { value: '', textContent: 'No reward' })];
    const known = (rewards || []).some((r) => r.id === s.reward.id);
    if (s.reward.id && !known) opts.push(el('option', { value: s.reward.id, textContent: s.reward.title || 'Picked reward' }));
    for (const r of rewards || []) {
      opts.push(el('option', {
        value: r.id,
        textContent: `${r.title} · ${r.cost.toLocaleString()} pts${r.needsText ? '' : ' (no text box)'}${r.enabled ? '' : ' (paused on Twitch)'}`,
      }));
    }
    sel.replaceChildren(...opts);
    sel.value = s.reward.id;
    const cap = $('tts-capture');
    cap.textContent = state.capturing ? 'Waiting… redeem it now (click to cancel)' : 'Use the next one redeemed';
    cap.classList.toggle('primary', state.capturing);

    const hint = $('tts-reward-hint');
    const picked = (rewards || []).find((r) => r.id === s.reward.id);
    const bits = [];
    if (state.capturing) bits.push('Redeem the reward you want on your channel (it must ask for text). The first one redeemed becomes the TTS reward.');
    else if (!s.reward.id) bits.push('Pick a reward. It must have "Require viewer to enter text" switched on in Twitch.');
    else if (picked && !picked.needsText) bits.push('This reward has no text box, so there is nothing to read. Turn on "Require viewer to enter text" for it on Twitch.');
    else if (s.reward.enabled) bits.push(`Redeeming "${s.reward.title || 'this reward'}" reads the viewer's text out loud.`);
    else bits.push('The reward is off.');
    const parts = [bits.join(' ')];
    if (rewardsError) {
      parts.push(el('br'), el('span', { className: 'tts-warn', textContent: rewardsError }));
      if (/Connect Twitch|Reconnect Twitch/.test(rewardsError)) {
        const b = el('button', { type: 'button', textContent: state.twitch.signedIn ? 'Reconnect Twitch' : 'Connect Twitch' });
        b.onclick = connectTwitch;
        parts.push(' ', b);
      }
    }
    if (twitchAuth?.status === 'pending') {
      parts.push(el('br'), 'Open ', el('a', { href: twitchAuth.verificationUri, target: '_blank', rel: 'noopener', textContent: 'twitch.tv/activate' }),
        ' and approve code ', el('code', { textContent: twitchAuth.userCode }));
    }
    hint.replaceChildren(...parts);

    // voice
    const vs = $('tts-voice');
    const list = [...voices];
    if (s.voice && !list.some((v) => v.name === s.voice)) list.unshift({ name: s.voice, lang: '' });
    const groups = new Map();
    for (const v of list) {
      const lang = (v.lang || '').replace('_', '-');
      const key = lang.toLowerCase().startsWith('en') ? 'English' : lang || 'Other';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(v);
    }
    const order = [...groups.keys()].sort((a, b) => (a === 'English' ? -1 : b === 'English' ? 1 : a.localeCompare(b)));
    vs.replaceChildren(
      el('option', { value: '', textContent: 'Computer default' }),
      ...order.map((k) => {
        const g = el('optgroup', { label: k });
        g.append(...groups.get(k).map((v) => el('option', { value: v.name, textContent: v.lang && k === 'English' ? `${v.name} (${v.lang.replace('_', '-')})` : v.name })));
        return g;
      }),
    );
    vs.value = s.voice;
    if (document.activeElement !== $('tts-speed')) $('tts-speed').value = s.speed;
    if (document.activeElement !== $('tts-volume')) $('tts-volume').value = s.volume;
    renderSliders();
    $('tts-engine').textContent = `Plays on this computer through ${state.engine}; OBS picks it up as desktop audio.${voices.length ? '' : ' Loading voices…'}`;

    // rules
    setIfIdle($('tts-template'), s.template);
    $('tts-maxchars').value = String(s.maxChars);
    if (!$('tts-maxchars').value) $('tts-maxchars').append(el('option', { value: String(s.maxChars), textContent: `${s.maxChars} characters`, selected: true }));
    $('tts-maxqueue').value = String(s.maxQueue);
    if (!$('tts-maxqueue').value) $('tts-maxqueue').append(el('option', { value: String(s.maxQueue), textContent: String(s.maxQueue), selected: true }));
    $('tts-links').checked = s.skipLinks;
    $('tts-emotes').checked = s.readEmotes;
    setIfIdle($('tts-blocked'), s.blocked.join('\n'));

    // log
    $('tts-log').replaceChildren(
      ...(log.length
        ? log.slice(0, 30).map((e) =>
            el('li', { className: `tts-log-${e.result}` },
              el('span', { className: 'when', textContent: fmtTime(e.time) }),
              el('span', { className: 'res', textContent: RESULT[e.result] || e.result }),
              el('b', { textContent: e.user }),
              e.text ? el('span', { className: 'tts-text', textContent: ` ${e.text}` }) : null,
              e.result !== 'queued' ? el('span', { className: 'hint', textContent: ` · ${e.detail}` }) : null,
            ))
        : [el('li', { className: 'hint', textContent: 'Nothing read yet.' })]),
    );
  }

  window.addEventListener('zzb-event', (e) => {
    const ev = e.detail;
    if (ev.type === 'tts') {
      const hadCapture = state?.capturing;
      state = ev;
      if (hadCapture && !ev.capturing && rewards !== null) loadRewards();
      render();
    } else if (ev.type === 'tts-log') {
      log.unshift(ev);
      if (log.length > 100) log.pop();
      render();
    } else if (ev.type === 'auth') {
      twitchAuth = ev;
      if (ev.error) showError(ev.error);
      if (ev.status === 'signed-in' && dlg.open) loadRewards();
      else render();
    }
  });
})();
