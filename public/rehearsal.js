// Simulation never publishes a chat event. The optional workflow test calls
// only the isolated local rehearsal endpoint and renders cues without audio.
(() => {
  const params = new URLSearchParams(location.search);
  if (['overlay', 'popout', 'chat'].some(k => params.has(k))) return;
  const open = document.getElementById('open-rehearsal');
  if (!open) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'rehearsal';
  dialog.setAttribute('aria-labelledby', 'rh-heading');
  dialog.innerHTML = `
    <div class="dlg-head"><h2 id="rh-heading">Stream rehearsal</h2><button id="rh-close">Close</button></div>
    <strong>Live stream health</strong>
    <div id="rh-health"></div>
    <p class="hint" id="rh-obs"></p>
    <p class="hint" id="rh-performance"></p>
    <div class="rh-line"><strong>Event simulator</strong><span>Private preview · sound off</span></div>
    <p class="hint">Samples stay here. They never run commands, change OBS, post messages or update history.</p>
    <form id="rh-form">
      <label>Event<select name="kind"></select></label>
      <label>Viewer<input name="viewer" value="NightOwl" maxlength="40"></label>
      <label>Amount<input name="quantity" type="number" min="1" max="1000000" value="25" required></label>
      <label>Message<input name="message" value="What a stream!" maxlength="300"></label>
      <button class="primary">Simulate</button>
    </form>
    <div class="rh-line">
      <button id="rh-run">Run busy chat for 30s</button><button id="rh-reset">Reset</button>
      <label><input id="rh-mic" type="checkbox"> Show mic muted</label>
    </div>
    <div class="rh-preview">
      <div><h3>Simulated chat</h3><div id="rh-chat"></div></div>
      <div><h3>Overlay preview</h3><div id="rh-stage"></div></div>
    </div>
    <p id="rh-result" role="status"></p>
    <button id="rh-test">Rehearse enabled automations</button>
    <pre id="rh-trace" style="white-space:pre-wrap;overflow-wrap:anywhere"></pre>`;
  document.body.append(dialog);
  const $ = id => dialog.querySelector('#rh-' + id);
  const form = $('form');
  const { kind, viewer, quantity, message } = form.elements;
  const samples = {
    raid: ['Twitch raid', 'twitch', 25, 'raiders'],
    sub: ['Twitch subscription', 'twitch', 1, 'sub'],
    resub: ['Twitch resub', 'twitch', 3, 'months'],
    gift: ['Gifted subs', 'twitch', 5, 'gifts'],
    bits: ['Twitch cheer', 'twitch', 100, 'bits'],
    superchat: ['YouTube Super Chat', 'youtube', 5, 'USD'],
    member: ['YouTube membership', 'youtube', 1, 'member'],
    follow: ['Twitch follow', 'twitch'],
    reward: ['Channel points (message = ID or title)', 'twitch', 100, 'points'],
    obs: ['OBS (message = event name)', 'obs'],
    external: ['External (message = event name)', 'external'],
    twitch: ['Twitch chat', 'twitch'],
    youtube: ['YouTube chat', 'youtube'],
    kick: ['Kick chat', 'kick'],
    tiktok: ['TikTok chat', 'tiktok'],
  };
  for (const [key, [name]] of Object.entries(samples)) kind.add(new Option(name, key));
  kind.onchange = () => {
    const amount = samples[kind.value][2];
    quantity.disabled = !amount;
    quantity.value = amount || '';
    quantity.step = kind.value === 'superchat' ? '0.01' : '1';
    quantity.min = quantity.step;
  };

  // Live diagnostics only mirror the same events already sent to the desk.
  const platforms = { twitch: 'Twitch', youtube: 'YouTube', kick: 'Kick', tiktok: 'TikTok' };
  const states = new Map();
  const counts = new Map();
  let obs, connected = false;
  function health() {
    if (!dialog.open) return;
    const cards = Object.entries(platforms).map(([key, name]) => {
      const card = document.createElement('div');
      const state = states.get(key) || 'off';
      card.dataset.state = state;
      const value = document.createElement('strong');
      value.textContent = counts.has(key) ? counts.get(key).toLocaleString() + ' viewers' : '—';
      card.append(name + ' · ' + state, value);
      return card;
    });
    $('health').replaceChildren(...cards);
    if (!connected) $('obs').textContent = 'Waiting for the bot to connect…';
    else if (obs?.status !== 'connected') $('obs').textContent = 'OBS · ' + (obs?.status || 'off');
    else {
      const audio = obs.audio || [];
      $('obs').textContent = ['OBS connected', obs.streaming ? 'Streaming' : 'Stream off', obs.recording ? 'Recording' : 'Recording off',
        audio.filter(a => !a.muted).length + ' of ' + audio.length + ' audio inputs unmuted'].join(' · ');
    }
  }
  window.addEventListener('zzb-event', ({ detail: ev }) => {
    if (ev.type === 'profile') { if (dialog.open) dialog.close(); return; }
    if (ev.type === 'status') states.set(ev.platform, ev.state);
    else if (ev.type === 'viewers') {
      if (ev.count == null) counts.delete(ev.platform);
      else counts.set(ev.platform, ev.count);
    } else if (ev.type === 'obs') obs = ev;
    else return;
    connected = true;
    health();
  });
  window.addEventListener('zzb-disconnected', () => {
    connected = false;
    obs = null;
    states.clear();
    counts.clear();
    health();
  });

  let frame, run, controller, values, number, people;
  let alerts = [], boxes = [], ready = false;
  const stage = $('stage');
  function send(sample) {
    if (ready && dialog.open) frame.contentWindow.postMessage({ type: 'rehearsal', sample }, location.origin);
  }
  function size() {
    if (frame) frame.style.transform = 'scale(' + stage.clientWidth / 1920 + ')';
  }
  new ResizeObserver(size).observe(stage);
  function stop() {
    clearInterval(run);
    run = null;
    $('run').textContent = 'Run busy chat for 30s';
  }
  function reset() {
    $('trace').textContent = '';
    stop();
    ready = false;
    number = 0;
    people = new Set();
    values = { viewers: 90, twitch_viewers: 60, youtube_viewers: 30, peak_today: 90, chatters_today: 0, messages_today: 0,
      last_chatter: '—', last_sub: '—', last_gift: '—', last_raid: '—', last_bits: '—', last_superchat: '—', last_member: '—' };
    $('chat').replaceChildren();
    $('mic').checked = false;
    $('result').textContent = 'Preparing preview…';
    form.querySelector('button').disabled = $('run').disabled = true;
    const next = frame = document.createElement('iframe');
    next.title = 'Muted sample overlay';
    next.onload = () => {
      if (frame !== next || !dialog.open) return;
      ready = true;
      size();
      send({ type: 'setup', textBoxes: boxes.filter(b => b.enabled).length ? boxes : [
        { enabled: true, position: 'bottom-left', text: 'Sample · {messages_today} messages · {viewers} viewers',
          name: 'Sample', fontSize: 48, color: '#ffffff', background: 'dark' },
      ] });
      send({ type: 'values', values });
      send({ type: 'mic', show: $('mic').checked });
      form.querySelector('button').disabled = $('run').disabled = false;
      $('result').textContent = 'Preview ready. Using enabled text boxes and alerts where available, with sample fallbacks.';
    };
    next.src = '/stage.html?rehearsal=1';
    stage.replaceChildren(next);
  }
  $('mic').onchange = () => send({ type: 'mic', show: $('mic').checked });

  function simulate(type, user, text, amount) {
    if (!ready || !dialog.open) return;
    const [title, platform, , unit] = samples[type];
    const event = type !== platform;
    const value = type === 'superchat' ? '$' + amount.toFixed(2) : unit ? amount + ' ' + unit : '';
    const line = renderMessage({
      id: 'rehearsal-' + ++number, user, platform, time: Date.now(), badges: [],
      kind: event ? 'highlight' : 'message', amount: value,
      parts: [{ type: 'text', text: event ? title + (text ? ' · ' + text : '') : text }],
    });
    const chat = $('chat');
    chat.append(line);
    if (chat.children.length > 100) chat.firstElementChild.remove();
    chat.scrollTop = chat.scrollHeight;
    if (!event) {
      people.add(platform + ':' + user);
      values.last_chatter = user;
      values.messages_today++;
      values.chatters_today = people.size;
    } else if (type !== 'follow') values['last_' + (type === 'resub' ? 'sub' : type)] = user;
    send({ type: 'values', values });
    if (!event) { $('result').textContent = 'Sample chat added.'; return; }
    const match = alerts.filter(a => a.enabled && a.event === type && a.platforms.includes(platform) && amount >= a.minAmount)
      .sort((a, b) => b.minAmount - a.minAmount)[0];
    const replacements = { user, message: text, amount: value, platform: platforms[platform] };
    const label = match ? match.message.replace(/\{(\w+)\}/g, (token, key) => replacements[key.toLowerCase()] ?? token)
      : user + ' · ' + title + (value ? ' · ' + value : '');
    send({ type: 'alert', text: label, emoji: match?.emoji ?? '✦', color: match?.color || '#4789ff',
      animation: match?.animation || 'pop', durationSeconds: match?.durationSeconds || 3, time: Date.now() });
    $('result').textContent = match ? 'Matched alert · ' + match.name : 'Sample alert · No enabled alert matched this event.';
  }
  $('test').onclick = async () => {
    const session = controller;
    const type = kind.value, platform = samples[type][1];
    const text = message.value.trim(), user = viewer.value.trim() || 'Viewer';
    const special = ['reward','obs','external'].includes(type);
    const event = {type:special ? type : type === platform ? 'chat' : 'activity',platform,user,
      message:text,amount:Number(quantity.value),...(special ? {value:text} : type === platform ? {} : {kind:type})};
    $('test').disabled = true;
    try {
      const res = await fetch('/api/studio/rehearse',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({profile:window.chatProfile,event}),signal:session.signal});
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      if (session !== controller || session.signal.aborted) return;
      $('trace').textContent = data.runs.length ? data.runs.map(run=>[
        run.name+' · '+run.status+' · '+run.queue,
        ...run.trace,...run.notices.map(n=>'Private notice · '+n),
        ...run.cues.map(c=>c.type+' · '+(c.text || c.sound)), run.detail,
      ].filter(Boolean).join('\n')).join('\n\n') : 'No enabled automation matched this sample.';
      for (const run of data.runs) for (const cue of run.cues || []) if (cue.type === 'alert')
        send({...cue,time:Date.now(),color:'#4789ff',durationSeconds:3,animation:'slide'});
    } catch (err) { if (!session.signal.aborted) $('trace').textContent = err.message; }
    finally { $('test').disabled = false; }
  };
  form.onsubmit = e => {
    e.preventDefault();
    simulate(kind.value, viewer.value.trim() || 'Viewer', message.value.trim(), Number(quantity.value));
  };
  $('run').onclick = () => {
    if (run) { stop(); return; }
    const phrases = ['Hey everyone!', 'What game is next?', 'Nice save!', 'One more round?', 'Hello from chat'];
    const events = ['raid', 'bits', 'gift', 'superchat', 'member', 'sub'];
    let tick = 0;
    run = setInterval(() => {
      const type = tick % 25 === 0 ? events[tick / 25] : ['twitch', 'youtube', 'kick', 'tiktok'][tick % 4];
      simulate(type, 'Viewer' + (tick % 23 + 1), phrases[tick % phrases.length], samples[type][2]);
      $('run').textContent = 'Stop run · ' + Math.ceil((150 - tick) / 5) + 's';
      if (++tick === 150) stop();
    }, 200);
  };
  $('reset').onclick = reset;
  dialog.onclose = () => {
    window.stopStudioHealth?.($('performance'));
    stop();
    controller?.abort();
    frame = null;
    ready = false;
    stage.replaceChildren();
    $('chat').replaceChildren();
    alerts = boxes = [];
    form.reset();
    kind.onchange();
  };
  $('close').onclick = () => dialog.close();
  window.addEventListener('rehearsal-enabled', ({ detail }) => { if (!detail.enabled) dialog.close(); });
  open.onclick = async () => {
    dialog.showModal();
    window.startStudioHealth?.($('performance'));
    health();
    $('result').textContent = 'Reading overlay settings…';
    form.querySelector('button').disabled = $('run').disabled = $('reset').disabled = true;
    const request = controller = new AbortController();
    try {
      const response = await fetch('/api/onstream', { signal: AbortSignal.any([request.signal, AbortSignal.timeout(4000)]) });
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (request.signal.aborted || !dialog.open) return;
      alerts = data.alerts;
      boxes = data.textBoxes;
    } catch { /* If the feature is off the local sample still works. */ }
    if (request.signal.aborted || !dialog.open) return;
    $('reset').disabled = false;
    reset();
  };
})();
