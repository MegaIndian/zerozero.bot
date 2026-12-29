// The OBS page: text boxes in a 3x3 grid, alerts one at a time, and MIC MUTED while the mic is muted. Everything comes from
// /onstream-events, so changes made in the app or by Ask AI show up without a refresh.
(() => {
  const params = new URLSearchParams(location.search);
  const only = params.get('only'); // "alerts" or "text"
  const oneBox = params.get('box')?.toLowerCase();
  const POSITIONS = ['top-left', 'top-center', 'top-right', 'middle-left', 'center', 'middle-right', 'bottom-left', 'bottom-center', 'bottom-right'];
  const grid = document.getElementById('grid');
  const cells = Object.fromEntries(
    POSITIONS.map((p) => {
      const c = document.createElement('div');
      c.className = `cell ${p}`;
      grid.append(c);
      return [p, c];
    }),
  );

  let boxes = [];
  let values = {};

  const fill = (text) =>
    text.replace(/\{(\w+)\}/g, (whole, key) => {
      const k = key.toLowerCase();
      if (k === 'time') return new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      return values[k] ?? whole;
    });

  function renderBoxes() {
    for (const c of Object.values(cells)) c.replaceChildren();
    if (only === 'alerts') return;
    for (const b of boxes) {
      if (!b.enabled || (oneBox && b.name.toLowerCase() !== oneBox)) continue;
      const el = document.createElement('div');
      el.className = `box ${b.background}`;
      el.style.fontSize = `${b.fontSize}px`;
      el.style.color = b.color;
      el.textContent = fill(b.text);
      (cells[b.position] ?? cells['top-right']).append(el);
    }
  }

  // ---------- sounds (made here, no files) ----------
  let audio;
  const clips = new Set();
  function tone(freq, start, length, type = 'sine', gain = 0.25) {
    const t = audio.currentTime + start;
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    o.connect(g).connect(audio.destination);
    o.start(t);
    o.stop(t + length + 0.05);
  }
  const SOUNDS = {
    chime: () => { tone(880, 0, 0.5); tone(1318.5, 0.12, 0.7); },
    bell: () => { tone(659.3, 0, 1.4, 'triangle', 0.3); tone(1318.5, 0, 1.0, 'sine', 0.12); },
    pop: () => { tone(420, 0, 0.12, 'square', 0.15); tone(840, 0.05, 0.12, 'sine', 0.2); },
    fanfare: () => { [523.3, 659.3, 784, 1046.5].forEach((f, i) => tone(f, i * 0.13, i === 3 ? 0.9 : 0.25, 'sawtooth', 0.12)); },
  };
  function playSound(name) {
    if (/^clip-[0-9a-f-]{36}$/.test(name)) {
      const clip = new Audio('/api/studio/audio/' + name);
      clips.add(clip);
      clip.onended = clip.onerror = () => clips.delete(clip);
      clip.play().catch(() => clips.delete(clip));
      return;
    }
    if (!SOUNDS[name]) return;
    try {
      audio ??= new AudioContext();
      if (audio.state === 'suspended') audio.resume();
      SOUNDS[name]();
    } catch { /* no audio here */ }
  }

  // ---------- alerts, one at a time ----------
  const queue = [];
  let playing = false;
  let alertTimer;
  const box = document.getElementById('alert');
  function next() {
    const a = queue.shift();
    if (!a) { playing = false; return; }
    playing = true;
    box.style.setProperty('--c', a.color);
    box.querySelector('.emoji').textContent = a.emoji || '';
    box.querySelector('.text').textContent = a.text;
    box.className = `show ${a.animation}`;
    playSound(a.sound);
    alertTimer = setTimeout(() => {
      box.className = 'hide';
      alertTimer = setTimeout(next, 700);
    }, a.durationSeconds * 1000);
  }

  function receive(ev) {
    if (ev.type === 'clear-alerts') {
      clearTimeout(alertTimer);
      queue.length = 0;
      playing = false;
      box.className = '';
      for (const clip of clips) clip.pause();
      clips.clear();
      audio?.close().catch(()=>{});
      audio = undefined;
    }
    if (ev.type === 'sound' && only !== 'text' && Date.now() - ev.time < 10000) playSound(ev.sound);
    if (ev.type === 'setup') { boxes = ev.textBoxes; renderBoxes(); }
    else if (ev.type === 'mic') document.getElementById('mic').hidden = !ev.show || params.get('mic') === '0';
    else if (ev.type === 'values') { values = ev.values; renderBoxes(); }
    else if (ev.type === 'alert' && only !== 'text' && Date.now() - ev.time < 60_000) {
      if (queue.length < 30) queue.push(ev);
      if (!playing) next();
    }
  }
  // A rehearsal never subscribes to the broadcast feed. Only its same-origin
  // parent can send it samples. A real OBS source never installs this listener.
  if (params.get('rehearsal') === '1') {
    window.addEventListener('message', e => {
      if (window === parent || e.source !== parent || e.origin !== location.origin || e.data?.type !== 'rehearsal') return;
      const ev = e.data.sample;
      if (ev?.type === 'alert') receive({ ...ev, sound: 'none' });
      else if (ev?.type === 'setup' || ev?.type === 'values' || ev?.type === 'mic') receive(ev);
    });
    return;
  }
  const events = new EventSource('/onstream-events');
  events.onmessage = e => {
    let ev;
    try { ev = JSON.parse(e.data); } catch { return; }
    receive(ev);
  };
  setInterval(renderBoxes, 30_000); // keeps {time} current
})();
