// AI auto-Predictions window: the on/off switch, the microphone and live transcript, how sure
// the AI must be, the cooldown, viewers' !predict ideas, and a log of what the AI did and why.
// Self-contained like ask.js: adds its own menu item (under Predictions), side panel and styles.
//
// The transcript is made here, in this window, by Whisper running on this computer
// (stt-worker.js). Audio never leaves the computer; only the text goes to the app, which keeps
// the last few minutes in memory for the AI model you picked.
(() => {
  if (new URLSearchParams(location.search).has('overlay')) return;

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
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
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
    <p class="hint">The AI listens to what you say and reads chat, then opens a Twitch Prediction when something is about to happen, locks it, and pays out when the result is clear. It pays out by itself only when it's sure and can quote proof; otherwise it asks you.</p>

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

    <details open>
      <summary>Your voice</summary>
      <label class="check"><input type="checkbox" name="listen"> Listen to my microphone</label>
      <div class="grid">
        <label>Microphone<select name="micId"><option value="">Computer's default</option></select></label>
        <label>Speech model<select name="speechModel">
          <option value="auto">Automatic</option>
          <option value="tiny">Tiny: fastest, ~40 MB</option>
          <option value="base">Base: better, ~80 MB</option>
          <option value="small">Small: best, ~250 MB, needs a good GPU</option>
          <option value="base-multi">Base, any language</option>
        </select></label>
      </div>
      <div class="ap-mic"><button type="button" data-mic-start class="primary" hidden>Start listening</button><span class="ap-meter" aria-hidden="true"><i data-meter></i></span><span class="status" data-mic-status>Microphone off.</span></div>
      <div class="ap-transcript" data-transcript aria-live="off"></div>
      <p class="hint">Speech is turned into text on this computer (Whisper). The first time, the speech model downloads once (from Hugging Face). Audio is never sent anywhere; the text of the last few minutes goes only to the AI model below, and nothing is saved.</p>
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
        <label>Minutes of talk and chat it sees<input name="memoryMin" type="number" min="1" max="15"></label>
      </div>
      <label class="check"><input type="checkbox" name="announce"> Post a short line in Twitch chat when it opens one</label>
      <p class="hint">It never opens one while another prediction is running, and it only locks and pays out the ones it opened.</p>
    </details>

    <details>
      <summary>AI model</summary>
      <label>Which AI decides<select name="provider">
        <option value="same">Same as Ask AI</option>
        <option value="anthropic">Claude (your key from Ask AI)</option>
        <option value="local">Local model (free, private)</option>
      </select></label>
      <label data-for="anthropic">Claude model<input name="claudeModel" maxlength="80"></label>
      <label data-for="local">Local model<input name="localModel" maxlength="160" placeholder="qwen3:8b"></label>
      <p class="hint">It checks every 20 seconds when something new was said or typed. With Claude that costs a little each time; a smaller model like claude-haiku-5-5, or a local model, costs less. Local models use the server address set in Ask AI.</p>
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
  for (const name of ['listen', 'suggestOn', 'announce']) field(name).onchange = (e) => save({ [name]: e.target.checked });
  for (const name of ['suggestCooldownSec', 'cooldownMin', 'maxPerHour', 'memoryMin']) field(name).onchange = (e) => save({ [name]: Number(e.target.value) });
  for (const name of ['suggestCommand', 'claudeModel', 'localModel', 'provider', 'speechModel', 'micId']) field(name).onchange = (e) => save({ [name]: e.target.value });
  field('thresholdPct').oninput = (e) => { $('[data-threshold-label]').textContent = `${e.target.value}%`; };
  field('thresholdPct').onchange = (e) => save({ thresholdPct: Number(e.target.value) });

  $('[data-main]').onchange = (e) => {
    // This window becomes the one that listens (it asked for the microphone).
    if (e.target.checked) store.set(LISTENER_KEY, '1');
    save({ enabled: e.target.checked });
  };
  $('[data-check]').onclick = async (e) => {
    e.target.disabled = true;
    try { state = await post('/api/autopredict/check'); render(); } catch (err) { showError(err.message); }
    e.target.disabled = false;
  };
  $('[data-clear-queue]').onclick = () => post('/api/autopredict/suggestions/clear').then((s) => { state = s; render(); }).catch((e) => showError(e.message));
  $('[data-mic-start]').onclick = () => { store.set(LISTENER_KEY, '1'); if (state) mic.follow(state.settings, true); };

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
    for (const k of ['listen', 'suggestOn', 'announce', 'suggestCommand', 'suggestCooldownSec', 'cooldownMin', 'maxPerHour', 'memoryMin', 'provider', 'claudeModel', 'localModel', 'speechModel', 'thresholdPct']) setVal(k, s[k]);
    $('[data-threshold-label]').textContent = `${s.thresholdPct}%`;
    if (![...field('micId').options].some((o) => o.value === s.micId)) field('micId').append(el('option', { value: s.micId, textContent: 'Saved microphone' }));
    setVal('micId', s.micId);
    for (const d of dlg.querySelectorAll('[data-for]')) d.hidden = d.dataset.for !== s.provider;
    $('[data-check]').disabled = !s.enabled || state.busy;
    $('[data-status]').textContent = state.busy ? 'Thinking…' : s.enabled ? state.status : 'Off. Nothing is listening, and nothing goes to the AI.';
    $('[data-ai-status]').textContent = state.aiProblem || `Ready (${state.provider === 'local' ? 'local model' : 'Claude'}).`;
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

    showTranscript(state.transcript);
    mic.follow(s);
  }

  async function settle(outcomeId, btn) {
    btn.disabled = true;
    try { state = await post('/api/autopredict/settle', { outcomeId }); render(); } catch (err) { showError(err.message); btn.disabled = false; }
  }

  function showTranscript(lines) {
    const box = $('[data-transcript]');
    const near = box.scrollHeight - box.scrollTop - box.clientHeight < 30;
    box.replaceChildren(...(lines.length
      ? lines.map((l) => el('p', {}, el('small', { textContent: clock(l.t) }), ` ${l.text}`))
      : [el('p', { className: 'hint', textContent: 'What you say shows up here.' })]));
    if (near) box.scrollTop = box.scrollHeight;
  }

  // ---------- the microphone and speech to text ----------
  const LISTENER_KEY = 'zzb.autopredict.listener';
  const clientId = Math.random().toString(36).slice(2, 12);
  const MODELS = { tiny: 'onnx-community/whisper-tiny.en', base: 'onnx-community/whisper-base.en', small: 'onnx-community/whisper-small.en', 'base-multi': 'onnx-community/whisper-base' };

  const mic = (() => {
    let stream = null;
    let ctx = null;
    let worker = null;
    let release = null; // frees the lock that makes only one window per browser listen
    let running = false;
    let hold = false; // waiting for a click, or it failed: don't retry on every update
    let want = null; // { micId, model }
    let n = 0;
    const micStatus = (t) => { $('[data-mic-status]').textContent = t; };

    async function hasGpu() {
      try { return Boolean(navigator.gpu && (await navigator.gpu.requestAdapter())); } catch { return false; }
    }

    function stop(reason = 'Microphone off.') {
      running = false;
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
      ctx?.close().catch(() => {});
      ctx = null;
      worker?.terminate();
      worker = null;
      release?.();
      release = null;
      $('[data-meter]').style.width = '0';
      $('[data-mic-start]').hidden = true;
      micStatus(reason);
    }

    function needClick() {
      stop('Click Start listening to turn the microphone on.');
      hold = true;
      $('[data-mic-start]').hidden = false;
    }

    // Cuts the sound into phrases: starts on speech, ends after a short pause or 12 seconds.
    function chunker(rate, onPhrase) {
      let parts = [];
      let speech = 0;
      let quiet = 0;
      let floor = 0.004;
      const FRAME = rate / 10; // 100 ms
      let frame = [];
      let frameLen = 0;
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
        const talking = rms > Math.max(0.012, floor * 3);
        if (!talking) floor = floor * 0.95 + rms * 0.05;
        if (talking || speech) parts.push(f);
        if (talking) { speech++; quiet = 0; } else if (speech) quiet++;
        if (speech && (quiet >= 7 || parts.length >= 120)) {
          if (speech >= 4) {
            const all = new Float32Array(parts.reduce((a, p) => a + p.length, 0));
            let k = 0;
            for (const p of parts) { all.set(p, k); k += p.length; }
            onPhrase(all);
          }
          parts = [];
          speech = 0;
          quiet = 0;
        }
      };
    }

    async function start(fromClick = false) {
      if (fromClick) hold = false;
      if (running || !want) return;
      if (!navigator.mediaDevices?.getUserMedia) return micStatus('This browser has no microphone access.');
      running = true;
      // Made first, while a click still counts: browsers only start sound right after one.
      ctx = new AudioContext({ sampleRate: 16000 });
      ctx.resume().catch(() => {});
      // Only one window per browser listens (two windows would hear the same words twice).
      if (navigator.locks) {
        const got = await new Promise((resolve) => {
          navigator.locks.request('zzb-autopredict-mic', { ifAvailable: true }, (lock) => {
            if (!lock) { resolve(false); return; }
            resolve(true);
            return new Promise((r) => { release = r; });
          });
        });
        if (!got) { running = false; ctx.close().catch(() => {}); ctx = null; return micStatus('Another window of the app is listening.'); }
      }
      try {
        // Without a recent click the browser keeps sound paused; ask for one instead of waiting.
        await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 400))]).catch(() => {});
        if (ctx.state !== 'running') return needClick();
        micStatus('Asking for the microphone…');
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { deviceId: want.micId ? { exact: want.micId } : undefined, channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        if (!running) return stop();
        listMics();
        const gpu = await hasGpu();
        const key = want.model === 'auto' ? (gpu ? 'base' : 'tiny') : want.model;
        worker = new Worker('/stt-worker.js', { type: 'module' });
        const ready = new Promise((resolve, reject) => {
          worker.onmessage = (e) => {
            const m = e.data;
            if (m.type === 'progress') micStatus(`Downloading the speech model (once): ${m.percent}%`);
            else if (m.type === 'note') micStatus(m.message);
            else if (m.type === 'ready') resolve(m.device);
            else if (m.type === 'error') reject(new Error(m.message));
          };
          worker.onerror = (e) => reject(new Error(e.message || 'The speech worker stopped.'));
        });
        micStatus('Loading the speech model…');
        worker.postMessage({ type: 'load', model: MODELS[key], device: gpu ? 'webgpu' : 'wasm' });
        const dev = await ready;
        if (!running) return stop();

        let busy = false;
        const backlog = [];
        const next = () => {
          if (busy || !backlog.length || !worker) return;
          busy = true;
          const audio = backlog.shift();
          worker.postMessage({ type: 'audio', id: ++n, audio, multilingual: key === 'base-multi' }, [audio.buffer]);
        };
        worker.onmessage = (e) => {
          const m = e.data;
          if (m.type === 'text') {
            busy = false;
            if (m.text) post('/api/autopredict/transcript', { clientId, text: m.text }).catch(() => {});
            next();
          } else if (m.type === 'error') {
            busy = false;
            micStatus(`Speech problem: ${m.message}`);
            next();
          }
        };

        if (!ctx) return stop();
        if (ctx.state !== 'running') return needClick();
        const code = `registerProcessor('zzb-tap', class extends AudioWorkletProcessor {
          process(inputs) { const c = inputs[0] && inputs[0][0]; if (c) this.port.postMessage(c.slice(0)); return true; }
        });`;
        await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
        const src = ctx.createMediaStreamSource(stream);
        const tap = new AudioWorkletNode(ctx, 'zzb-tap');
        const feed = chunker(ctx.sampleRate, (audio) => {
          if (backlog.length > 3) backlog.shift(); // falling behind: drop the oldest
          backlog.push(audio);
          next();
        });
        tap.port.onmessage = (e) => feed(e.data);
        src.connect(tap);
        $('[data-mic-start]').hidden = true;
        const label = stream.getAudioTracks()[0]?.label || 'microphone';
        micStatus(`Listening to ${label} · ${key === 'base-multi' ? 'base, any language' : key} model on the ${dev === 'webgpu' ? 'GPU' : 'CPU'}`);
        if (fromClick) store.set(LISTENER_KEY, '1');
      } catch (err) {
        const msg = err.name === 'NotAllowedError'
          ? 'The microphone is blocked. Allow it for this app (in the browser bar, or in your computer\'s privacy settings), then switch Listen off and on.'
          : err.name === 'NotFoundError' || err.name === 'OverconstrainedError'
            ? 'That microphone is not plugged in. Pick another one.'
            : `Could not start listening: ${err.message}`;
        stop(msg);
        hold = true;
        $('[data-mic-start]').hidden = false;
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
    function follow(s, click = false) {
      if (click) hold = false;
      const on = state.active && s.enabled && s.listen && store.get(LISTENER_KEY) === '1';
      const next = on ? { micId: s.micId, model: s.speechModel } : null;
      const changed = JSON.stringify(next) !== JSON.stringify(want);
      want = next;
      if (!on) {
        if (running || stream) stop(s.enabled && s.listen ? 'Listening in another window.' : 'Microphone off.');
        if (state.active && s.enabled && s.listen && store.get(LISTENER_KEY) !== '1') { $('[data-mic-start]').hidden = false; micStatus('Click Start listening to use the microphone in this window.'); }
        return;
      }
      if (changed) hold = false;
      if (changed && running) stop('Switching…');
      if (!running && !hold) start(click);
    }

    navigator.mediaDevices?.addEventListener?.('devicechange', listMics);
    return { start, stop, follow, listMics };
  })();

  // ---------- open / close, live updates ----------
  openBtn.onclick = async () => {
    showError('');
    dlg.showModal();
    try { state = await (await fetch('/api/autopredict')).json(); render(); } catch {}
    mic.listMics();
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
    } else if (ev?.type === 'autopredict-line' && state) {
      state.transcript = [...state.transcript, { t: ev.t, text: ev.text }].slice(-60);
      if (dlg.open) showTranscript(state.transcript);
    } else if (ev?.type === 'profile' && !ev.quiet) {
      fetch('/api/autopredict').then((r) => (r.ok ? r.json() : null)).then((s) => { if (s) { state = s; render(); } else { state = null; mic.stop(); } }).catch(() => {});
    } else if (ev?.type === 'profile' && ev.features?.some((f) => (f.id === 'autoPredictions' || f.id === 'predictions') && !f.on)) {
      mic.stop();
      document.getElementById('auto-live').hidden = true;
    }
  });
})();
