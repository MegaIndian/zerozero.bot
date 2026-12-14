// Predictions window: sign in to Twitch, start a prediction, watch the points, lock, pay out or refund.
(() => {
  const $ = (id) => document.getElementById(id);
  const dlg = $('predictions');
  const form = $('pr-form');
  const outcomesBox = $('pr-outcomes');
  const COLORS = ['#387aff', '#f5009b', '#00d6b8', '#ff8f00', '#7f5af0', '#29c74f', '#ff5c5c', '#ffd400', '#00a3ff', '#c46fff'];
  const MAX_OUTCOMES = 10;
  const OUTCOME_MAX = 25;

  let auth = { status: 'signed-out' };
  let prediction = null;
  let lastError = '';
  let tick;

  const post = async (path, body = {}) => {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong.');
    return data;
  };

  const showError = (msg) => {
    lastError = msg || '';
    $('pr-error').hidden = !lastError;
    $('pr-error').textContent = lastError;
  };

  // ---------- new prediction form ----------
  function addOutcome(value = '') {
    if (outcomesBox.children.length >= MAX_OUTCOMES) return;
    const i = outcomesBox.children.length;
    const row = document.createElement('div');
    row.className = 'outcome-row';
    const sw = document.createElement('span');
    sw.className = 'swatch';
    sw.style.background = COLORS[i % COLORS.length];
    const input = document.createElement('input');
    input.maxLength = OUTCOME_MAX;
    input.placeholder = i === 0 ? 'Yes' : i === 1 ? 'No' : `Answer ${i + 1}`;
    input.value = value;
    input.setAttribute('aria-label', `Answer ${i + 1}`);
    row.append(sw, input);
    if (i >= 2) {
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.textContent = '✕';
      rm.setAttribute('aria-label', 'Remove answer');
      rm.onclick = () => { row.remove(); recolor(); };
      row.append(rm);
    }
    outcomesBox.append(row);
    $('pr-add-outcome').hidden = outcomesBox.children.length >= MAX_OUTCOMES;
  }
  function recolor() {
    [...outcomesBox.children].forEach((row, i) => {
      row.querySelector('.swatch').style.background = COLORS[i % COLORS.length];
    });
    $('pr-add-outcome').hidden = outcomesBox.children.length >= MAX_OUTCOMES;
  }
  function resetForm(keep) {
    outcomesBox.replaceChildren();
    const answers = keep?.outcomes?.map((o) => o.title) ?? ['Yes', 'No'];
    answers.forEach((a) => addOutcome(a));
    form.title.value = keep?.title ?? '';
    updateCount();
  }
  const updateCount = () => {
    document.querySelector('.count[data-for="title"]').textContent = `${form.title.value.length}/45`;
  };
  form.title.addEventListener('input', updateCount);
  $('pr-add-outcome').onclick = () => addOutcome();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('pr-start');
    btn.disabled = true;
    showError('');
    try {
      const outcomes = [...outcomesBox.querySelectorAll('input')].map((i) => i.value.trim() || i.placeholder);
      const { prediction: p } = await post('/api/predictions/start', {
        title: form.title.value,
        outcomes,
        windowSeconds: Number(form.window.value),
      });
      prediction = p;
      render();
    } catch (err) {
      showError(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  // ---------- running / finished prediction ----------
  // Two-click confirm for anything that pays out or refunds points.
  function confirmButton(label, confirmLabel, cls, onConfirm) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (cls) b.className = cls;
    let armed = false;
    let t;
    b.onclick = async () => {
      if (!armed) {
        armed = true;
        b.textContent = confirmLabel;
        b.classList.add('confirming');
        t = setTimeout(() => { armed = false; b.textContent = label; b.classList.remove('confirming'); }, 4000);
        return;
      }
      clearTimeout(t);
      b.disabled = true;
      try { await onConfirm(); } catch (err) { showError(err.message); b.disabled = false; }
    };
    return b;
  }

  const act = async (action, winningOutcomeId) => {
    showError('');
    const { prediction: p } = await post(`/api/predictions/${action}`, { winningOutcomeId });
    prediction = p;
    render();
  };

  function timeLeft(p) {
    const end = new Date(p.createdAt).getTime() + p.windowSeconds * 1000;
    return Math.max(0, Math.round((end - Date.now()) / 1000));
  }
  const fmtTime = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  function renderCurrent(p) {
    $('pr-title').textContent = p.title;
    const total = p.outcomes.reduce((a, o) => a + o.points, 0);
    const state = {
      ACTIVE: () => {
        const left = timeLeft(p);
        return left > 0 ? `Voting open · ${fmtTime(left)} left` : 'Voting closing…';
      },
      LOCKED: () => 'Voting locked · pick the winner or refund',
      RESOLVED: () => 'Paid out',
      CANCELED: () => 'Cancelled · points refunded',
    }[p.status]();
    $('pr-state').textContent = `${state} · ${total.toLocaleString()} points`;

    const bars = $('pr-bars');
    bars.replaceChildren();
    p.outcomes.forEach((o, i) => {
      const pct = total ? Math.round((o.points / total) * 100) : 0;
      const bar = document.createElement('div');
      bar.className = `bar${p.winningOutcomeId === o.id ? ' won' : ''}`;
      const top = document.createElement('div');
      top.className = 'bar-top';
      const name = document.createElement('b');
      name.textContent = o.title;
      const stats = document.createElement('span');
      stats.textContent = `${pct}% · ${o.points.toLocaleString()} pts · ${o.users} ${o.users === 1 ? 'person' : 'people'}`;
      top.append(name, stats);
      const track = document.createElement('div');
      track.className = 'bar-track';
      const fill = document.createElement('div');
      fill.className = 'bar-fill';
      fill.style.width = `${pct}%`;
      // Twitch colours two-answer predictions blue and pink; more answers get the app's palette.
      fill.style.background = p.outcomes.length === 2 ? (o.color === 'PINK' ? '#f5009b' : '#387aff') : COLORS[i % COLORS.length];
      track.append(fill);
      bar.append(top, track);
      bars.append(bar);
    });

    const actions = $('pr-actions');
    actions.replaceChildren();
    if (p.status === 'ACTIVE' || p.status === 'LOCKED') {
      if (p.status === 'ACTIVE') {
        const lock = document.createElement('button');
        lock.type = 'button';
        lock.textContent = 'Lock voting';
        lock.onclick = () => act('lock').catch((e) => showError(e.message));
        actions.append(lock);
      }
      for (const o of p.outcomes) {
        actions.append(confirmButton(`${o.title} won`, `Pay out “${o.title}”?`, 'primary', () => act('resolve', o.id)));
      }
      actions.append(confirmButton('Cancel & refund', 'Refund everyone?', 'danger', () => act('cancel')));
    } else {
      const again = document.createElement('button');
      again.type = 'button';
      again.className = 'primary';
      again.textContent = 'New prediction';
      again.onclick = () => { prediction = { ...p, _dismissed: true }; resetForm(); render(); };
      const repeat = document.createElement('button');
      repeat.type = 'button';
      repeat.textContent = 'Run it again';
      repeat.onclick = () => { prediction = { ...p, _dismissed: true }; resetForm(p); render(); };
      actions.append(again, repeat);
    }
  }

  // ---------- page state ----------
  function render() {
    const signedIn = auth.status === 'signed-in';
    $('pr-signin').hidden = signedIn;
    $('pr-connect').hidden = auth.status === 'pending';
    $('pr-code').hidden = auth.status !== 'pending';
    if (auth.status === 'pending') {
      $('pr-user-code').textContent = auth.userCode || '';
      $('pr-link').href = auth.verificationUri || 'https://www.twitch.tv/activate';
    }
    const p = prediction && !prediction._dismissed ? prediction : null;
    $('pr-current').hidden = !signedIn || !p;
    $('pr-new').hidden = !signedIn || !!p;
    if (signedIn && p) renderCurrent(p);
    $('pr-account').textContent = signedIn ? `Signed in as ${auth.login} · ` : '';
    if (signedIn) {
      const out = document.createElement('button');
      out.type = 'button';
      out.textContent = 'Disconnect Twitch';
      out.onclick = () => post('/api/twitch/logout').catch((e) => showError(e.message));
      $('pr-account').append(out);
    }
    const live = prediction && (prediction.status === 'ACTIVE' || prediction.status === 'LOCKED');
    $('prediction-live').hidden = !live;
    clearInterval(tick);
    if (live && prediction.status === 'ACTIVE' && dlg.open) tick = setInterval(() => renderCurrent(prediction), 1000);
  }

  $('pr-connect').onclick = async () => {
    showError('');
    try {
      auth = await post('/api/twitch/login');
      render();
      if (auth.verificationUri) window.open(auth.verificationUri, '_blank', 'noopener');
    } catch (err) {
      showError(err.message);
    }
  };
  $('pr-cancel-login').onclick = () => post('/api/twitch/cancel').catch(() => {});

  $('open-predictions').onclick = () => {
    showError(auth.error || '');
    if (!outcomesBox.children.length) resetForm();
    dlg.showModal();
    render();
    if (auth.status === 'signed-in') post('/api/predictions/refresh').catch(() => {});
  };
  $('close-predictions').onclick = () => { dlg.close(); clearInterval(tick); };

  window.addEventListener('zzb-event', (e) => {
    const ev = e.detail;
    if (ev.type === 'auth') {
      auth = ev;
      if (ev.error) showError(ev.error);
      render();
    } else if (ev.type === 'prediction') {
      const dismissedId = prediction?._dismissed ? prediction.id : null;
      prediction = ev.prediction && ev.prediction.id === dismissedId ? { ...ev.prediction, _dismissed: true } : ev.prediction;
      if (ev.error && dlg.open) showError(ev.error);
      render();
    }
  });
})();
