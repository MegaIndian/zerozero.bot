// Read-only summaries of the same server events the full panels use.
(() => {
  const params = new URLSearchParams(location.search);
  if (['overlay', 'chat', 'popout'].some((p) => params.has(p))) return;
  const activity = document.getElementById('desk-activity');
  const prediction = document.getElementById('desk-predictions');
  const obs = document.getElementById('desk-obs');
  if (!activity || !prediction || !obs) return;

  function node(tag, text, className) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (className) el.className = className;
    return el;
  }
  const note = (text) => node('small', text, 'desk-note');
  const clock = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' });
  // Only use screened live events. Historical records can include blocked names.
  let recent = [];
  function showRecent() {
    if (!recent.length) {
      activity.replaceChildren(note('No new activity this session.'));
      return;
    }
    activity.replaceChildren(...recent.map((a) => {
      const row = node('div', '', 'desk-event');
      const icon = node('span', a.icon, 'desk-icon');
      icon.dataset.group = a.group;
      icon.setAttribute('aria-hidden', 'true');
      const info = node('div');
      info.append(node('strong', a.user), note(a.label));
      row.append(icon, info, node('time', clock.format(a.time)));
      return row;
    }));
  }
  window.addEventListener('zzb-activity-preview', ({ detail: a }) => {
    recent = [a, ...recent.filter((item) => item.id !== a.id)].slice(0, 4);
    showRecent();
  });

  function showPrediction(p) {
    if (!p || !['ACTIVE', 'LOCKED'].includes(p.status)) {
      prediction.replaceChildren(note('No active prediction.'));
      return;
    }
    const total = p.outcomes.reduce((sum, o) => sum + o.points, 0);
    const status = p.status === 'ACTIVE' ? 'Voting open' : 'Voting locked';
    prediction.replaceChildren(node('strong', p.title), note(status + ' · ' + total.toLocaleString() + ' points'));
    for (const o of p.outcomes) {
      const percent = total ? Math.round(100 * o.points / total) : 0;
      const row = node('div', '', 'desk-share');
      const bar = node('progress');
      bar.max = 100;
      bar.value = percent;
      bar.setAttribute('aria-label', o.title);
      row.append(node('span', o.title), node('b', percent + '%'), bar);
      prediction.append(row);
    }
  }

  function showObs(s) {
    if (s.status !== 'connected') {
      obs.replaceChildren(note(s.status === 'connecting' ? 'Connecting to OBS…' : 'OBS is not connected.'));
      return;
    }
    const status = [s.streaming && 'Streaming', s.recording && 'Recording'].filter(Boolean).join(' · ');
    obs.replaceChildren(node('strong', s.current || 'No scene selected', 'desk-scene'), note(status || 'Connected'));
  }

  showRecent();
  let signedIn;
  prediction.replaceChildren(note('Checking predictions…'));
  obs.replaceChildren(note('Checking OBS…'));
  window.addEventListener('zzb-event', ({ detail: ev }) => {
    if (ev.type === 'obs') showObs(ev);
    if (ev.type === 'auth') {
      signedIn = ev.status === 'signed-in';
      prediction.replaceChildren(note(signedIn ? 'No active prediction.' : 'Connect Twitch to use predictions.'));
    }
    if (ev.type === 'prediction' && signedIn !== false) {
      if (ev.error) prediction.replaceChildren(note('Could not refresh predictions.'));
      else showPrediction(ev.prediction);
    }
    if (ev.type === 'activity' && ev.offStream) {
      recent = recent.filter((item) => item.id !== ev.id);
      showRecent();
    }
    if (ev.type === 'banned-words') {
      recent = [];
      showRecent();
    }
  });
  window.addEventListener('zzb-disconnected', () => {
    signedIn = undefined;
    for (const card of [prediction, obs]) card.replaceChildren(note('Waiting for the bot to reconnect…'));
  });
})();
