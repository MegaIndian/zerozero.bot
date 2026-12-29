// AI auto-Predictions window: the on/off switch, how fast it reacts, how sure the AI must be,
// the cooldown, viewers' !predict ideas, and a log of what the AI did and why. What you say
// comes from the Voice window (voice.js), which works on its own without this.
// Self-contained like ask.js: adds its own menu item (under Predictions), side panel and styles.
(() => {
  const page = new URLSearchParams(location.search);
  if (page.has('overlay') || page.has('popout')) return; // a pop-out must not take the microphone from the main window

  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = '/auto-predictions.css';
  document.head.append(css);

  const el = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids.filter((k) => k != null && k !== false));
    return n;
  };
  const post = async (path, body = {}) => {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong.');
    return data;
  };
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  // ---------- menu item, under Predictions ----------
  const prBtn = document.getElementById('open-predictions');
  const openBtn = el('button', { id: 'open-auto-predictions', type: 'button', className: 'nav-item' },
    el('span', { className: 'ico', textContent: '✦' }), 'AI Predictions ', el('span', { className: 'live-tag', id: 'auto-live', textContent: 'ON', hidden: true }));
  openBtn.querySelector('.ico').setAttribute('aria-hidden', 'true');
  if (prBtn) prBtn.after(openBtn);
  else document.querySelector('nav.nav')?.append(openBtn);
  // Other windows add their items next to Predictions as they load; stay right under it.
  window.addEventListener('load', () => prBtn?.after(openBtn));

  // ---------- the window ----------
  const dlg = el('dialog', { id: 'auto-predictions', className: 'wide' });
  dlg.setAttribute('aria-labelledby', 'ap-title');
  dlg.innerHTML = `
    <div class="dlg-head"><h2 id="ap-title">AI auto-Predictions</h2><button type="button" data-close aria-label="Close">✕</button></div>
    <p class="hint">The AI listens to what you say and reads chat, then opens a Twitch Prediction when something is about to happen, locks it, and pays out when the result is clear. It pays out by itself only when it's sure and can quote you saying who won; otherwise it asks you.</p>

    <div class="ap-main">
      <label class="toggle ap-big"><input type="checkbox" data-main><span class="switch" aria-hidden="true"></span> <b>Let the AI run predictions</b></label>
      <button type="button" data-check>Check now</button>
    </div>
    <p class="ap-status" data-status></p>
    <p class="error" data-error hidden></p>

    <section class="ap-card" data-pending hidden>
      <h3>Who won?</h3>
      <p data-pending-text></p>
      <ul class="ap-proof" data-proof></ul>
      <div class="row wrap" data-pending-actions></div>
    </section>

    <p class="ap-voice" data-voice hidden><span data-voice-text></span> <button type="button" data-open-voice>Open Voice</button></p>

    <details open>
      <summary>How fast</summary>
      <label>Start a prediction<select name="openOn">
        <option value="words">As I'm talking (fastest)</option>
        <option value="sentence">When I finish the sentence</option>
      </select></label>
      <p class="hint">“As I'm talking” asks the AI after a couple of words, again and again as you go on. It can guess early and get one wrong; cancel refunds everyone.</p>
      <label>Seconds of talk and chat the AI sees<input name="contextSec" type="number" min="10" max="300"></label>
      <p class="status" data-speed></p>
    </details>

    <details>
      <summary>Chat ideas</summary>
      <label class="check"><input type="checkbox" name="suggestOn"> Let viewers suggest predictions</label>
      <div class="grid">
        <label>Command<input name="suggestCommand" maxlength="20"></label>
        <label>Wait per viewer (seconds)<input name="suggestCooldownSec" type="number" min="0" max="3600"></label>
      </div>
      <p class="hint" data-suggest-hint></p>
      <div class="ap-queue" data-queue></div>
      <div class="row"><button type="button" data-clear-queue>Clear the list</button></div>
    </details>

    <details>
      <summary>Rules</summary>
      <label>Pay out by itself only when at least <b data-threshold-label></b> sure
        <input name="thresholdPct" type="range" min="50" max="100" step="5">
      </label>
      <p class="hint">Twitch can't undo a payout. Below this, you get a button for each answer and Cancel.</p>
      <div class="grid">
        <label>Minutes between AI predictions<input name="cooldownMin" type="number" min="1" max="30"></label>
        <label>Most per hour<input name="maxPerHour" type="number" min="1" max="12"></label>
        <label>Voting time if the AI doesn't pick one<select name="windowSeconds">
          <option value="30">30 seconds</option><option value="60">1 minute</option><option value="120">2 minutes</option>
          <option value="300">5 minutes</option><option value="600">10 minutes</option>
        </select></label>
      </div>
      <label class="check"><input type="checkbox" name="announce"> Post a short line in Twitch chat when it opens one</label>
      <p class="hint">It never opens one while another prediction is running, and it only locks and pays out the ones it opened.</p>
    </details>

    <details>
      <summary>AI model</summary>
      <label>Which AI decides<select name="provider">
        <option value="fast">Fastest: Claude Haiku 5.5, or your local model</option>
        <option value="same">Same as Ask AI</option>
        <option value="anthropic">Another Claude model</option>
        <option value="local">Model server from Ask AI</option>
      </select></label>
      <label data-for="anthropic">Claude model<input name="claudeModel" maxlength="80"></label>
      <label data-for="local">Server model<input name="localModel" maxlength="160" placeholder="qwen3:8b"></label>
      <p class="hint">Predictions send recent chat and speech transcripts to the selected provider. Check the server address in Ask AI before enabling predictions.</p>
      <p class="hint">Uses your Anthropic key from Ask AI, or the local model set there. Bigger Claude models are slower and cost more per question, so they are asked at most every 10 seconds; the fast ones about once a second while you talk. Nothing is asked while it's cooling down.</p>
      <p class="status" data-ai-status></p>
    </details>

    <h3 class="ap-log-title">What the AI did</h3>
    <div class="ap-log" data-log></div>`;
  document.body.append(dlg);
  const $ = (s) => dlg.querySelector(s);
  const field = (name) => dlg.querySelector(`[name="${name}"]`);

  let state = null;
  const showError = (msg) => { $('[data-error]').hidden = !msg; $('[data-error]').textContent = msg || ''; };

  const save = (changes) =>
    post('/api/autopredict/settings', changes).then((s) => { state = s; render(); showError(''); }).catch((e) => showError(e.message));

  // Inputs save as soon as they change.
  for (const name of ['suggestOn', 'announce']) field(name).onchange = (e) => save({ [name]: e.target.checked });
  for (const name of ['suggestCooldownSec', 'cooldownMin', 'maxPerHour', 'contextSec', 'windowSeconds']) field(name).onchange = (e) => save({ [name]: Number(e.target.value) });
  for (const name of ['suggestCommand', 'claudeModel', 'localModel', 'provider', 'openOn']) field(name).onchange = (e) => save({ [name]: e.target.value });
  field('thresholdPct').oninput = (e) => { $('[data-threshold-label]').textContent = `${e.target.value}%`; };
  field('thresholdPct').onchange = (e) => save({ thresholdPct: Number(e.target.value) });

  $('[data-main]').onchange = (e) => save({ enabled: e.target.checked });
  $('[data-open-voice]').onclick = () => document.getElementById('open-voice')?.click();
  $('[data-check]').onclick = async (e) => {
    e.target.disabled = true;
    try { state = await post('/api/autopredict/check'); render(); } catch (err) { showError(err.message); }
    e.target.disabled = false;
  };
  $('[data-clear-queue]').onclick = () => post('/api/autopredict/suggestions/clear').then((s) => { state = s; render(); }).catch((e) => showError(e.message));

  const setVal = (name, v) => {
    const f = field(name);
    if (document.activeElement === f) return; // don't fight the person typing
    if (f.type === 'checkbox') f.checked = Boolean(v);
    else f.value = v;
  };

  function render() {
    if (!state) return;
    const s = state.settings;
    $('[data-main]').checked = s.enabled;
    document.getElementById('auto-live').hidden = !(s.enabled && state.active);
    for (const k of ['openOn', 'suggestOn', 'announce', 'suggestCommand', 'suggestCooldownSec', 'cooldownMin', 'maxPerHour', 'contextSec', 'windowSeconds', 'provider', 'claudeModel', 'localModel', 'thresholdPct']) setVal(k, s[k]);
    $('[data-threshold-label]').textContent = `${s.thresholdPct}%`;
    for (const d of dlg.querySelectorAll('[data-for]')) d.hidden = d.dataset.for !== s.provider;
    $('[data-check]').disabled = !s.enabled || state.busy;
    $('[data-status]').textContent = state.busy ? 'Thinking…' : s.enabled ? state.status : 'Off. Nothing goes to the AI.';
    field('provider').disabled = state.provider === 'codex';
    $('[data-ai-status]').textContent = state.aiProblem || `Ready (${state.provider === 'codex' ? 'ChatGPT via Codex, overrides model selection' : state.provider === 'local' ? 'local model' : 'Claude'}).`;
    $('[data-ai-status]').className = `status${state.aiProblem ? '' : ' good'}`;
    $('[data-suggest-hint]').textContent = `Viewers type “${s.suggestCommand} will I beat this level?”. The AI picks good ones and thanks the viewer in chat. Mods and you skip the wait.`;

    // Who won? (the AI wasn't sure enough)
    const p = state.pending;
    $('[data-pending]').hidden = !p;
    if (p) {
      $('[data-pending-text]').textContent = `The AI thinks “${p.winner}” won, but won't pay out by itself: ${p.why}. ${p.reason}`;
      $('[data-proof]').replaceChildren(...p.proof.map((line) => el('li', { textContent: `“${line}”` })));
      const actions = $('[data-pending-actions]');
      actions.replaceChildren(
        ...p.outcomes.map((o) => {
          const b = el('button', { type: 'button', className: o.id === p.outcomeId ? 'primary' : '', textContent: `${o.title} won` });
          b.onclick = () => settle(o.id, b);
          return b;
        }),
        (() => { const b = el('button', { type: 'button', className: 'danger', textContent: 'Cancel & refund' }); b.onclick = () => settle(null, b); return b; })(),
      );
    }

    // Suggestions
    const q = $('[data-queue]');
    q.replaceChildren(...(state.queue.length
      ? state.queue.map((i) => {
          const rm = el('button', { type: 'button', textContent: 'Remove', title: 'Take this idea off the list' });
          rm.onclick = () => post('/api/autopredict/suggestions/remove', { id: i.id }).then((st) => { state = st; render(); }).catch((e) => showError(e.message));
          return el('div', { className: 'ap-item' }, el('span', {}, el('b', { textContent: i.user }), ` ${i.text}`), el('small', { textContent: clock(i.time) }), rm);
        })
      : [el('p', { className: 'hint', textContent: 'No ideas from chat yet.' })]));

    // Log
    const LABEL = { opened: 'Opened', locked: 'Locked', settled: 'Paid out', 'needs-you': 'Needs you', skipped: 'Skipped', error: 'Problem', info: 'Note', you: 'You' };
    $('[data-log]').replaceChildren(...(state.log.length
      ? state.log.map((l) => el('div', { className: `ap-item ${l.kind}` }, el('small', { textContent: clock(l.t) }), el('span', { className: 'tag', textContent: LABEL[l.kind] || l.kind }), el('span', { textContent: l.text })))
      : [el('p', { className: 'hint', textContent: 'Nothing yet.' })]));

    $('[data-speed]').textContent = state.lastMs == null ? '' : `The AI's last answer took ${(state.lastMs / 1000).toFixed(1)} s${state.fast ? '' : '. Pick “Fastest” under AI model for quicker ones'}. Asked ${state.asked} times in the last hour (${state.askedMax} at most).`;
    renderVoice();
  }

  // It works from chat alone too, but it's meant to hear you.
  let voice = null;
  function renderVoice() {
    const on = voice?.active && voice.settings.on;
    $('[data-voice]').hidden = !state?.settings.enabled || (on && voice.listening);
    $('[data-voice-text]').textContent = !voice?.active
      ? 'Voice is switched off in this profile, so the AI only reads chat. Switch it on in Profile → Features….'
      : on ? "Voice is on but isn't hearing you yet." : 'Voice is off, so the AI only reads chat. Switch it on and it hears you too.';
    $('[data-open-voice]').hidden = !voice?.active;
  }

  async function settle(outcomeId, btn) {
    btn.disabled = true;
    try { state = await post('/api/autopredict/settle', { outcomeId, predictionId: state.pending?.predictionId }); render(); } catch (err) { showError(err.message); btn.disabled = false; }
  }

  // ---------- open / close, live updates ----------
  openBtn.onclick = async () => {
    showError('');
    dlg.showModal();
    try { state = await (await fetch('/api/autopredict')).json(); render(); } catch {}
  };
  dlg.querySelector('[data-close]').onclick = () => dlg.close();

  // A shortcut from the Predictions window.
  const prDlg = document.getElementById('predictions');
  if (prDlg) {
    const go = el('button', { type: 'button', className: 'ap-link', textContent: '✦ Let the AI run predictions from what you say' });
    go.onclick = () => openBtn.click();
    prDlg.append(el('p', { className: 'hint ap-link-row' }, go));
  }

  window.addEventListener('zzb-event', (e) => {
    const ev = e.detail;
    if (ev?.type === 'autopredict') {
      state = ev;
      render();
    } else if (ev?.type === 'voice') {
      voice = ev;
      renderVoice();
    } else if (ev?.type === 'profile' && !ev.quiet) {
      fetch('/api/autopredict').then((r) => (r.ok ? r.json() : null)).then((s) => { if (s) { state = s; render(); } else state = null; }).catch(() => {});
    } else if (ev?.type === 'profile' && ev.features?.some((f) => (f.id === 'autoPredictions' || f.id === 'predictions') && !f.on)) {
      document.getElementById('auto-live').hidden = true;
    }
  });
})();
