// Viewer graph: average viewers and a rolling average over any span
// (minutes, hours, days, weeks or months). Data comes from /api/viewers/history.
(() => {
  const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
  const UNITS = [
    ['min', 'minutes', MIN],
    ['h', 'hours', HOUR],
    ['d', 'days', DAY],
    ['w', 'weeks', 7 * DAY],
    ['mo', 'months', 30 * DAY],
  ];
  const unitMs = (u) => (UNITS.find((x) => x[0] === u) || UNITS[1])[2];
  const unitName = (u, n) => {
    const name = (UNITS.find((x) => x[0] === u) || UNITS[1])[1];
    return n === 1 ? name.slice(0, -1) : name;
  };
  const SVG = 'http://www.w3.org/2000/svg';

  const dlg = document.getElementById('graph');
  const chartBox = document.getElementById('g-chart');
  const el = (id) => document.getElementById(id);
  const spanN = el('g-span-n'), spanUnit = el('g-span-unit');
  const winN = el('g-win-n'), winUnit = el('g-win-unit');
  const seriesSel = el('g-series');

  for (const sel of [spanUnit, winUnit]) {
    for (const [v, label] of UNITS) {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = label;
      sel.appendChild(o);
    }
  }

  const KEY = 'zzb-graph';
  let prefs = { spanN: 24, spanUnit: 'h', winN: 1, winUnit: 'h', series: 'total' };
  try { prefs = { ...prefs, ...JSON.parse(localStorage.getItem(KEY) || localStorage.getItem('osb-graph') || '{}') }; } catch {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch {} };

  function syncInputs() {
    spanN.value = prefs.spanN;
    spanUnit.value = prefs.spanUnit;
    winN.value = prefs.winN;
    winUnit.value = prefs.winUnit;
    seriesSel.value = prefs.series;
    for (const b of document.querySelectorAll('.g-presets button')) {
      b.setAttribute('aria-pressed', String(b.dataset.span === `${prefs.spanN}${prefs.spanUnit}`));
    }
  }

  const fmt = (n) => (n == null ? '–' : Math.round(n).toLocaleString());
  const fmt1 = (n) => (n == null ? '–' : n < 10 ? n.toFixed(1) : Math.round(n).toLocaleString());
  function fmtDuration(ms) {
    if (!ms) return '0m';
    const m = Math.round(ms / MIN);
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    if (h < 48) return `${h}h ${m % 60}m`;
    return `${Math.floor(h / 24)}d ${h % 24}h`;
  }
  function fmtTime(t, spanMs, withDate) {
    const d = new Date(t);
    if (spanMs <= 12 * HOUR && !withDate) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (spanMs <= 120 * DAY) {
      return withDate || spanMs <= 3 * DAY
        ? d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
        : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
    }
    return d.toLocaleDateString([], withDate ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', year: '2-digit' });
  }

  function niceMax(v) {
    if (!(v > 0)) return 5;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
    return 10 * p;
  }

  const node = (tag, attrs, parent) => {
    const n = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, v);
    if (parent) parent.appendChild(n);
    return n;
  };

  // Splits points into runs where key is not null, so offline time shows as a gap.
  function runs(points, key) {
    const out = [];
    let cur = [];
    for (const p of points) {
      if (p[key] == null) { if (cur.length) out.push(cur); cur = []; }
      else cur.push(p);
    }
    if (cur.length) out.push(cur);
    return out;
  }

  let data = null;

  function draw() {
    chartBox.replaceChildren();
    if (!data) return;
    const W = Math.max(chartBox.clientWidth, 280);
    const H = chartBox.clientHeight || 280;
    const M = { l: 44, r: 12, t: 10, b: 24 };
    const iw = W - M.l - M.r, ih = H - M.t - M.b;
    const svg = node('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Viewer count over time' }, chartBox);

    const pts = data.points;
    const yMax = niceMax(Math.max(0, ...pts.map((p) => Math.max(p.avg ?? 0, p.rolling ?? 0))));
    const x = (t) => M.l + ((t + data.bucketMs / 2 - data.from) / data.spanMs) * iw;
    const xc = (t) => Math.min(M.l + iw, Math.max(M.l, x(t)));
    const y = (v) => M.t + ih - (v / yMax) * ih;

    // Grid + y labels
    const grid = node('g', { class: 'grid' }, svg);
    const axis = node('g', { class: 'axis' }, svg);
    for (let i = 0; i <= 4; i++) {
      const v = (yMax / 4) * i;
      node('line', { x1: M.l, x2: M.l + iw, y1: y(v), y2: y(v) }, grid);
      const tx = node('text', { x: M.l - 6, y: y(v) + 4, 'text-anchor': 'end' }, axis);
      tx.textContent = Number.isInteger(v) ? v.toLocaleString() : v.toFixed(1);
    }
    // X labels
    const ticks = Math.max(2, Math.min(6, Math.floor(iw / 140)));
    for (let i = 0; i <= ticks; i++) {
      const t = data.from + (data.spanMs / ticks) * i;
      const px = M.l + (iw / ticks) * i;
      const tx = node('text', { x: px, y: H - 6, 'text-anchor': i === 0 ? 'start' : i === ticks ? 'end' : 'middle' }, axis);
      tx.textContent = fmtTime(t, data.spanMs, false);
    }

    const hasData = pts.some((p) => p.avg != null || p.rolling != null);
    if (!hasData) {
      const tx = node('text', { x: M.l + iw / 2, y: M.t + ih / 2, 'text-anchor': 'middle', class: 'empty-msg' }, svg);
      tx.textContent = 'No viewer data in this span yet. It is saved every 30 seconds while you are live and the app is open.';
      return;
    }

    // Viewers area (average per bucket), with gaps while offline
    for (const run of runs(pts, 'avg')) {
      let d;
      if (run.length === 1) {
        const cx = xc(run[0].t), half = Math.max(1.5, iw / pts.length / 2 - 1);
        d = `M${cx - half},${y(0)}V${y(run[0].avg)}H${cx + half}V${y(0)}Z`;
      } else {
        d = `M${xc(run[0].t)},${y(0)}` + run.map((p) => `L${xc(p.t)},${y(p.avg)}`).join('') + `L${xc(run[run.length - 1].t)},${y(0)}Z`;
      }
      node('path', { d, class: 'area' }, svg);
    }
    // Rolling average line
    for (const run of runs(pts, 'rolling')) {
      const d = run.map((p, i) => `${i ? 'L' : 'M'}${xc(p.t)},${y(p.rolling)}`).join('');
      node('path', { d: run.length === 1 ? `${d}h0.01` : d, class: 'rolling' }, svg);
    }

    // Hover: crosshair snaps to the nearest bucket; one tooltip lists every value.
    const cross = node('line', { class: 'cross', y1: M.t, y2: M.t + ih, visibility: 'hidden' }, svg);
    const dotA = node('circle', { r: 4, class: 'dot', fill: 'var(--g-area)', visibility: 'hidden' }, svg);
    const dotR = node('circle', { r: 4, class: 'dot', fill: 'var(--g-line)', visibility: 'hidden' }, svg);
    const hit = node('rect', { x: M.l, y: M.t, width: iw, height: ih, fill: 'transparent', tabindex: 0 }, svg);
    const tip = document.createElement('div');
    tip.className = 'g-tip';
    tip.hidden = true;
    chartBox.appendChild(tip);

    let idx = -1;
    function show(i) {
      idx = Math.max(0, Math.min(pts.length - 1, i));
      const p = pts[idx];
      const px = xc(p.t);
      for (const n of [cross, dotA, dotR]) n.setAttribute('visibility', 'visible');
      cross.setAttribute('x1', px);
      cross.setAttribute('x2', px);
      dotA.setAttribute('visibility', p.avg == null ? 'hidden' : 'visible');
      dotR.setAttribute('visibility', p.rolling == null ? 'hidden' : 'visible');
      if (p.avg != null) { dotA.setAttribute('cx', px); dotA.setAttribute('cy', y(p.avg)); }
      if (p.rolling != null) { dotR.setAttribute('cx', px); dotR.setAttribute('cy', y(p.rolling)); }

      tip.replaceChildren();
      const when = document.createElement('div');
      when.className = 'when';
      when.textContent = data.bucketMs <= data.sampleMs
        ? fmtTime(p.t, data.spanMs, true)
        : `${fmtTime(p.t, data.spanMs, true)} – ${fmtTime(Math.min(p.t + data.bucketMs, data.to), data.spanMs, true)}`;
      tip.appendChild(when);
      const rows = [
        ['var(--g-area)', p.avg == null ? 'offline' : fmt1(p.avg), 'viewers (avg)'],
        ...(p.peak != null && data.bucketMs > data.sampleMs ? [[null, fmt(p.peak), 'peak']] : []),
        ['var(--g-line)', fmt1(p.rolling), `rolling avg (${el('g-legend-rolling').dataset.window})`],
      ];
      for (const [color, val, label] of rows) {
        const r = document.createElement('div');
        r.className = 'r';
        const k = document.createElement('i');
        k.className = 'key line';
        if (color) k.style.background = color; else k.style.visibility = 'hidden';
        const b = document.createElement('b');
        b.textContent = val;
        const s = document.createElement('span');
        s.textContent = label;
        r.append(k, b, s);
        tip.appendChild(r);
      }
      tip.hidden = false;
      const tw = tip.offsetWidth;
      const left = px + 12 + tw > W ? px - 12 - tw : px + 12;
      tip.style.left = `${Math.max(0, left)}px`;
      tip.style.top = `${M.t}px`;
    }
    function hide() {
      for (const n of [cross, dotA, dotR]) n.setAttribute('visibility', 'hidden');
      tip.hidden = true;
    }
    const nearest = (clientX) => {
      const rect = svg.getBoundingClientRect();
      const sx = ((clientX - rect.left) / rect.width) * W;
      let best = 0, bd = Infinity;
      pts.forEach((p, i) => { const d = Math.abs(xc(p.t) - sx); if (d < bd) { bd = d; best = i; } });
      return best;
    };
    hit.addEventListener('pointermove', (e) => show(nearest(e.clientX)));
    hit.addEventListener('pointerleave', hide);
    hit.addEventListener('focus', () => show(pts.length - 1));
    hit.addEventListener('blur', hide);
    hit.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') { show(idx - 1); e.preventDefault(); }
      if (e.key === 'ArrowRight') { show(idx + 1); e.preventDefault(); }
    });
  }

  function fillTable() {
    const table = el('g-table');
    table.replaceChildren();
    if (!data) return;
    const head = table.createTHead().insertRow();
    for (const h of ['Time', 'Viewers (avg)', 'Peak', 'Rolling avg']) {
      const th = document.createElement('th');
      th.textContent = h;
      head.appendChild(th);
    }
    const body = table.createTBody();
    for (const p of [...data.points].reverse()) {
      if (p.avg == null && p.rolling == null) continue;
      const r = body.insertRow();
      for (const v of [fmtTime(p.t, data.spanMs, true), fmt1(p.avg), fmt(p.peak), fmt1(p.rolling)]) r.insertCell().textContent = v;
    }
  }

  let loading = null;
  async function load() {
    const spanMs = Math.max(1, Number(prefs.spanN) || 1) * unitMs(prefs.spanUnit);
    const windowMs = Math.max(1, Number(prefs.winN) || 1) * unitMs(prefs.winUnit);
    const winLabel = `${prefs.winN} ${unitName(prefs.winUnit, Number(prefs.winN))}`;
    const legend = el('g-legend-rolling');
    legend.textContent = `Rolling average (${winLabel})`;
    legend.dataset.window = winLabel;
    el('g-rolling-now').previousElementSibling.textContent = `Rolling average, last ${winLabel}`;

    const ctrl = new AbortController();
    loading?.abort();
    loading = ctrl;
    chartBox.classList.add('loading');
    try {
      const q = new URLSearchParams({ span: spanMs, window: windowMs, series: prefs.series });
      const r = await fetch(`/api/viewers/history?${q}`, { signal: ctrl.signal });
      data = await r.json();
    } catch (err) {
      if (err.name === 'AbortError') return;
      el('g-note').textContent = 'Could not load viewer history. Is the app running?';
      return;
    } finally {
      if (loading === ctrl) chartBox.classList.remove('loading');
    }
    el('g-rolling-now').textContent = fmt1(data.stats.rollingNow);
    el('g-avg').textContent = fmt1(data.stats.avg);
    el('g-peak').textContent = fmt(data.stats.peak);
    el('g-live').textContent = fmtDuration(data.stats.liveMs);
    el('g-note').textContent =
      'Averages count only the time you were live. Viewer counts are saved every 30 seconds while the app is open. ' +
      `Each point here covers ${fmtDuration(data.bucketMs).replace(/ 0m$/, '')}.`;
    draw();
    fillTable();
  }

  // Controls
  function readInputs() {
    prefs.spanN = Math.min(999, Math.max(1, Math.round(Number(spanN.value) || 1)));
    prefs.spanUnit = spanUnit.value;
    prefs.winN = Math.min(999, Math.max(1, Math.round(Number(winN.value) || 1)));
    prefs.winUnit = winUnit.value;
    prefs.series = seriesSel.value;
    syncInputs();
    save();
    load();
  }
  for (const c of [spanN, spanUnit, winN, winUnit, seriesSel]) c.addEventListener('change', readInputs);
  for (const b of document.querySelectorAll('.g-presets button')) {
    b.addEventListener('click', () => {
      const [, n, u] = b.dataset.span.match(/^(\d+)(\D+)$/);
      prefs.spanN = Number(n);
      prefs.spanUnit = u;
      syncInputs();
      save();
      load();
    });
  }

  let timer;
  function open() {
    syncInputs();
    if (!dlg.open) dlg.showModal();
    load();
    clearInterval(timer);
    timer = setInterval(load, 30_000);
  }
  dlg.addEventListener('close', () => clearInterval(timer));
  el('open-graph').addEventListener('click', open);
  el('close-graph').addEventListener('click', () => dlg.close());
  new ResizeObserver(() => { if (dlg.open) draw(); }).observe(chartBox);

  // ?graph=1 opens the graph straight away (handy as its own OBS dock);
  // ?graph=30d (or 6h, 2w, 3mo, 90min) also sets the span.
  const g = new URLSearchParams(location.search).get('graph');
  if (g != null) {
    const m = g.match(/^(\d{1,3})(min|h|d|w|mo)$/);
    if (m) { prefs.spanN = Number(m[1]); prefs.spanUnit = m[2]; }
    open();
  }
})();
