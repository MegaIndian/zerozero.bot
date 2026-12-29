// Standalone viewer source. Do not load the desk, chat, microphone or event stream here.
(() => {
  const byId = id => document.getElementById(id);
  const card = byId('challenge'), box = byId('box'), word = byId('word');
  const route = byId('event'), hits = byId('hits'), time = byId('time'), bar = byId('remaining');
  let deadline = 0, lastUpdate = 0;

  function clear() {
    card.hidden = true;
    word.textContent = route.textContent = time.textContent = hits.textContent = '';
    bar.value = deadline = 0;
  }

  // Fit the actual glyphs, including long unbroken phrases. Only remeasure on changes.
  function fit() {
    if (card.hidden || !box.clientHeight) return;
    let low = 1, high = box.clientHeight * 0.86;
    for (let i = 0; i < 10; i++) {
      const size = (low + high) / 2;
      word.style.fontSize = size + 'px';
      if (word.scrollWidth <= box.clientWidth && word.scrollHeight <= box.clientHeight) low = size;
      else high = size;
    }
    word.style.fontSize = low + 'px';
  }

  function tick() {
    if (card.hidden) return;
    const ms = deadline - performance.now();
    if (ms <= 0 || Math.abs(Date.now() - lastUpdate) > 2000) return clear();
    bar.value = ms;
    const left = Math.ceil(ms / 1000);
    const display = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
    if (time.textContent !== display) time.textContent = display;
  }

  function draw(s, requested) {
    const interval = s.intervalSeconds * 1000;
    const remaining = s.endsAt - s.serverTime;
    if (s.running !== true || typeof s.word !== 'string' || !s.word.trim() || s.word.length > 120 ||
        typeof s.trigger !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(s.trigger) ||
        !Number.isSafeInteger(s.hits) || s.hits < 0 || !Number.isInteger(s.intervalSeconds) ||
        interval < 5000 || interval > 3600000 || !Number.isSafeInteger(s.endsAt) ||
        !Number.isSafeInteger(s.serverTime) || remaining <= 0 || remaining > interval) return clear();

    // Anchor to the bot's remaining duration, even if the OBS machine's clock differs.
    deadline = requested + remaining;
    if (deadline <= performance.now()) return clear();
    lastUpdate = Date.now();
    bar.max = interval;
    const changed = card.hidden || word.textContent !== s.word;
    card.hidden = false;
    if (changed) {
      word.textContent = s.word;
      fit();
    }
    route.textContent = '@' + s.trigger;
    hits.textContent = s.hits + (s.hits === 1 ? ' hit' : ' hits');
    tick();
  }

  async function refresh() {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1500);
    const requested = performance.now();
    try {
      const response = await fetch('/api/forbidden/overlay', { signal: controller.signal, cache: 'no-store' });
      if (!response.ok) return clear();
      draw(await response.json(), requested);
    } catch {
      clear();
    } finally {
      clearTimeout(timeout);
      // Poll just after a rotation so an expired phrase can be replaced promptly.
      const next = Math.min(500, Math.max(25, deadline - performance.now() + 15));
      setTimeout(refresh, card.hidden ? 1000 : next);
    }
  }

  window.addEventListener('resize', fit);
  setInterval(tick, 100);
  refresh();
})();
