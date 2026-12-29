// History window: go back to any past stream or day, months or years later, and see
// the viewer graph, every chat message, who subbed / gifted / followed and when, and
// the stream title. Everything is read from files on this computer; everything is kept until you
// pick a shorter "Keep history for" or delete a stream. Builds its own sidebar button and window, like the others.
(() => {
  if (new URLSearchParams(location.search).has('overlay')) return;

  const el = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids.filter((k) => k != null && k !== ''));
    return n;
  };
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const n0 = (v) => (v == null ? '–' : Math.round(v).toLocaleString());
  const fmtDur = (ms) => {
    const m = Math.round(ms / 60000);
    if (m < 60) return `${m} min`;
    return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
  };
  const fmtBytes = (b) => (b === 0 ? '0 B' : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);
  const time = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const dateLong = (t) => new Date(t).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const dateShort = (t) => new Date(t).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

  const KINDS = {
    sub: ['★', 'Subscribed', 'New member'],
    resub: ['★', 'Resubscribed', 'Member milestone'],
    gift: ['🎁', 'Gifted a sub', 'Gifted a membership'],
    'gift-bomb': ['🎁', 'Gifted subs to the community', 'Gifted memberships'],
    'gift-upgrade': ['★', 'Continued a gifted sub'],
    follow: ['♥', 'Followed'],
    ban: ['⛔', 'Banned', 'Removed by a mod'],
    timeout: ['⏱', 'Timed out'],
    unban: ['↺', 'Unbanned'],
    raid: ['⚑', 'Raided'],
    cheer: ['◆', 'Cheered'],
    superchat: ['$', 'Super Chat'],
    'ai-prediction': ['%', 'AI Prediction'],
  };
  const kindLabel = (a) => (a.platform === 'youtube' && KINDS[a.kind]?.[2]) || KINDS[a.kind]?.[1] || a.kind;
  const actDetail = (a) => {
    const b = [];
    if (a.kind === 'gift-bomb' && a.count) b.push(`${a.count} ${a.platform === 'youtube' ? 'memberships' : 'subs'}`);
    if (a.kind === 'raid' && a.count != null) b.push(`${a.count.toLocaleString()} viewers`);
    if (a.months) b.push(`${a.months} month${a.months === 1 ? '' : 's'}`);
    if (a.amount) b.push(a.amount);
    if (a.duration) b.push(fmtDur(a.duration * 1000));
    if (a.moderator) b.push(`by ${a.moderator}`);
    if (a.reason) b.push(`"${a.reason}"`);
    if (a.anonymous) b.push('anonymous');
    return b.join(' · ');
  };

  // ---------- window ----------
  let dlg, body, infoLine;
  const opened = new Date();
  const view = { y: opened.getFullYear(), m: opened.getMonth() + 1 };

  function buildWindow() {
    document.head.append(el('link', { rel: 'stylesheet', href: '/history.css' }));
    const after = document.getElementById('open-graph') || document.querySelector('#sidebar .nav-item');
    const btn = el('button', { type: 'button', id: 'open-history', className: (after?.className || 'nav-item').replace(' active', '') });
    if (after?.querySelector('.ico')) btn.append(el('span', { className: 'ico', textContent: '◷', ariaHidden: 'true' }));
    btn.append('History');
    if (after) after.after(btn);
    else document.body.prepend(btn);

    dlg = el('dialog', { id: 'history', className: 'wide hist-dlg' });
    dlg.setAttribute('aria-labelledby', 'hist-title');
    dlg.innerHTML = `
      <div class="dlg-head"><h2 id="hist-title">History</h2><button type="button" data-close aria-label="Close">✕</button></div>
      <div class="hist-info" id="hist-info"></div>
      <div id="hist-body"></div>`;
    document.body.append(dlg);
    body = dlg.querySelector('#hist-body');
    infoLine = dlg.querySelector('#hist-info');
    dlg.querySelector('[data-close]').addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    btn.addEventListener('click', () => {
      dlg.showModal();
      loadInfo();
      showMonth();
    });
  }

  async function getJson(url) {
    const r = await fetch(url);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Could not load history. Is the app running?');
    return d;
  }

  const KEEP = [['1d', '1 day'], ['1w', '1 week'], ['1m', '1 month'], ['1y', '1 year'], ['forever', 'Forever']];
  const keepName = (k) => (KEEP.find(([v]) => v === k)?.[1] ?? k).toLowerCase();

  async function loadInfo() {
    let d;
    try {
      d = await getJson('/api/history/info');
    } catch {
      infoLine.textContent = '';
      return;
    }
    const bytes = d.folders.reduce((a, f) => a + f.bytes, 0);
    // Oldest saved day, or the keep cutoff if that is later.
    const oldestT = d.oldest ? new Date(d.oldest.length === 7 ? `${d.oldest}-01T12:00` : `${d.oldest}T12:00`).getTime() : null;
    const sinceT = oldestT != null && d.cutoff != null ? Math.max(oldestT, d.cutoff) : oldestT;
    const since = sinceT == null ? 'nothing saved yet' : `saved since ${new Date(sinceT).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}`;

    const select = el('select', { id: 'hist-keep', ariaLabel: 'Keep history for' },
      ...KEEP.map(([v, label]) => el('option', { value: v, textContent: label })));
    select.value = d.keep || 'forever';
    const confirmBox = el('div', { className: 'hist-confirm', hidden: true });
    select.addEventListener('change', () => askKeep(select, d.keep || 'forever', confirmBox));

    const copy = el('button', { type: 'button', className: 'hist-copy', textContent: 'Copy folder path' });
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(d.folder); copy.textContent = 'Copied'; } catch { copy.textContent = d.folder; }
    });
    infoLine.replaceChildren(...[
      el('div', { className: 'hist-keep-row' },
        el('label', {}, 'Keep history for ', select),
        el('span', { className: 'hint' }, `On this computer only: ${since}, ${fmtBytes(bytes)}. `, copy)),
      d.keep && d.keep !== 'forever'
        ? el('p', { className: 'hint hist-keep-note', textContent: `Anything older than ${keepName(d.keep)} is deleted for good, checked every hour.` })
        : null,
      d.saveChat ? null : el('p', { className: 'hist-warn', textContent: 'Chat saving is off (Ask AI → Settings), so new chat is not being kept.' }),
      confirmBox,
    ].filter(Boolean));
    infoLine.title = d.folders.map((f) => `${f.label}: ${f.files} file${f.files === 1 ? '' : 's'}, ${fmtBytes(f.bytes)}`).join('\n');
  }

  async function saveKeep(k) {
    const r = await fetch('/api/history/keep', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keep: k }) });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(out.error || 'Could not save.');
    return out;
  }

  // A shorter setting deletes old history, so say exactly what goes before doing it.
  async function askKeep(select, was, box) {
    const k = select.value;
    box.hidden = true;
    let p;
    try {
      p = await getJson(`/api/history/keep?keep=${k}`);
    } catch (err) {
      box.replaceChildren(el('p', { className: 'error', textContent: err.message }));
      box.hidden = false;
      select.value = was;
      return;
    }
    const apply = async () => {
      try {
        await saveKeep(k);
        await loadInfo();
        showMonth();
      } catch (err) {
        box.replaceChildren(el('p', { className: 'error', textContent: err.message }));
        box.hidden = false;
      }
    };
    if (!p.lines) return apply(); // nothing to delete: just save it
    const f = p.byFolder;
    const parts = [
      f['chat-history'] && `${f['chat-history'].toLocaleString()} chat message${f['chat-history'] === 1 ? '' : 's'}`,
      f['viewer-history'] && `${f['viewer-history'].toLocaleString()} viewer count${f['viewer-history'] === 1 ? '' : 's'}`,
      f.activity && `${f.activity.toLocaleString()} sub, follow and ban event${f.activity === 1 ? '' : 's'}`,
      f['stream-info'] && `${f['stream-info'].toLocaleString()} title change${f['stream-info'] === 1 ? '' : 's'}`,
    ].filter(Boolean);
    const yes = el('button', { type: 'button', className: 'danger', textContent: `Delete and keep ${keepName(k)}` });
    const no = el('button', { type: 'button', textContent: 'Cancel' });
    no.addEventListener('click', () => { select.value = was; box.hidden = true; });
    yes.addEventListener('click', () => { yes.disabled = no.disabled = true; yes.textContent = 'Deleting…'; apply(); });
    box.replaceChildren(
      el('p', {}, el('b', { textContent: 'This deletes for good ' }),
        `everything from before ${new Date(p.cutoff).toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}: ${parts.join(', ')} (${fmtBytes(p.bytes)}). It can't be undone.`),
      el('div', { className: 'row' }, no, yes));
    box.hidden = false;
  }

  // ---------- month: calendar + stream list ----------
  async function showMonth() {
    body.replaceChildren(el('p', { className: 'hint', textContent: 'Loading…' }));
    let d;
    try {
      d = await getJson(`/api/history/month?y=${view.y}&m=${view.m}`);
    } catch (err) {
      body.replaceChildren(el('p', { className: 'error', textContent: err.message }));
      return;
    }
    const prev = el('button', { type: 'button', textContent: '‹', ariaLabel: 'Previous month' });
    const next = el('button', { type: 'button', textContent: '›', ariaLabel: 'Next month' });
    const now = new Date();
    const thisMonth = view.y === now.getFullYear() && view.m === now.getMonth() + 1;
    next.disabled = thisMonth;
    prev.addEventListener('click', () => { if (--view.m < 1) { view.m = 12; view.y--; } showMonth(); });
    next.addEventListener('click', () => { if (++view.m > 12) { view.m = 1; view.y++; } showMonth(); });
    const jump = el('input', { type: 'date', max: new Date().toLocaleDateString('sv-SE'), ariaLabel: 'Go to a day' });
    jump.addEventListener('change', () => {
      if (!jump.value) return;
      const [y, m, dd] = jump.value.split('-').map(Number);
      showDay(new Date(y, m - 1, dd).getTime());
    });
    const head = el('div', { className: 'hist-month-head' },
      prev, el('h3', { textContent: `${MONTHS[view.m - 1]} ${view.y}` }), next,
      el('label', { className: 'hist-jump' }, 'Go to day ', jump));

    // Calendar
    const byDate = new Map(d.days.map((x) => [x.date, x]));
    const cal = el('div', { className: 'hist-cal', role: 'grid' });
    for (const w of ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']) cal.append(el('div', { className: 'hist-dow', textContent: w }));
    const first = new Date(view.y, view.m - 1, 1);
    for (let i = 0; i < first.getDay(); i++) cal.append(el('div', { className: 'hist-day empty' }));
    const daysIn = new Date(view.y, view.m, 0).getDate();
    for (let day = 1; day <= daysIn; day++) {
      const key = `${view.y}-${String(view.m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const info = byDate.get(key);
      const t = new Date(view.y, view.m - 1, day).getTime();
      const cell = el('button', { type: 'button', className: 'hist-day' }, el('span', { className: 'num', textContent: day }));
      if (info?.liveMs) {
        cell.classList.add('live');
        cell.append(el('span', { className: 'peak', textContent: `▲ ${n0(info.peak)}` }), el('span', { className: 'len', textContent: fmtDur(info.liveMs) }));
      } else if (info?.messages || info?.activity) {
        cell.classList.add('some');
        cell.append(el('span', { className: 'len', textContent: info.messages ? `${n0(info.messages)} msgs` : `${info.activity} events` }));
      }
      if (t > Date.now()) cell.disabled = true;
      cell.title = info ? [info.liveMs ? `Live ${fmtDur(info.liveMs)}, peak ${n0(info.peak)}` : 'Not live', `${n0(info.messages)} chat messages`, info.subs ? `${info.subs} subs` : ''].filter(Boolean).join(' · ') : 'Nothing saved';
      cell.addEventListener('click', () => showDay(t));
      cal.append(cell);
    }

    // Streams
    const list = el('div', { className: 'hist-streams' });
    if (!d.streams.length) {
      list.append(el('p', { className: 'hint', textContent: 'No streams saved this month. Streams are saved while the app is running and you are live.' }));
    }
    for (const s of d.streams) {
      const title = s.titles.at(-1);
      const subs = s.activity.subs + s.activity.resubs + s.activity.gifted;
      const card = el('button', { type: 'button', className: 'hist-stream' },
        el('div', { className: 'when' }, el('b', { textContent: dateShort(s.start) }), ` ${time(s.start)} – ${time(s.end)} · ${fmtDur(s.end - s.start)}`),
        title ? el('div', { className: 'title', textContent: title.title + (title.category ? ` · ${title.category}` : '') }) : null,
        el('div', { className: 'nums' },
          el('span', {}, 'Avg ', el('b', { textContent: n0(s.viewers.total?.average) })),
          el('span', {}, 'Peak ', el('b', { textContent: n0(s.viewers.total?.peak) })),
          el('span', {}, el('b', { textContent: n0(s.messages) }), ' messages'),
          subs ? el('span', {}, el('b', { textContent: n0(subs) }), ' subs') : null,
          s.activity.follows ? el('span', {}, el('b', { textContent: n0(s.activity.follows) }), ' follows') : null,
        ));
      card.addEventListener('click', () => showRange(s.start, s.end, 'stream'));
      list.append(card);
    }
    body.replaceChildren(head, cal, el('h3', { className: 'hist-sub', textContent: 'Streams' }), list);
  }

  function showDay(t) {
    const start = new Date(t);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    showRange(start.getTime(), end.getTime() - 1, 'day');
  }

  // ---------- one stream or day ----------
  async function showRange(from, to, kind) {
    body.replaceChildren(el('p', { className: 'hint', textContent: 'Loading…' }));
    let d;
    try {
      d = await getJson(`/api/history/range?from=${from}&to=${to}`);
    } catch (err) {
      body.replaceChildren(el('p', { className: 'error', textContent: err.message }));
      return;
    }
    const back = el('button', { type: 'button', className: 'hist-back', textContent: `‹ ${MONTHS[new Date(from).getMonth()]} ${new Date(from).getFullYear()}` });
    back.addEventListener('click', () => {
      view.y = new Date(from).getFullYear();
      view.m = new Date(from).getMonth() + 1;
      showMonth();
    });
    const heading = kind === 'stream'
      ? `${dateLong(from)}, ${time(from)} – ${sameDay(from, to) ? time(to) : `${dateShort(to)} ${time(to)}`}`
      : dateLong(from);
    const titles = d.titles.length
      ? el('div', { className: 'hist-titles' }, ...d.titles.map((x) => el('div', {}, el('b', { textContent: x.title || '(no title)' }), x.category ? ` · ${x.category}` : '')))
      : null;

    // Streams inside a day: quick links.
    const inDay = kind === 'day' && d.streams.length
      ? el('div', { className: 'hist-chips' }, 'Streams this day: ', ...d.streams.map((s) => {
          const b = el('button', { type: 'button', textContent: `${time(s.start)} – ${time(s.end)}` });
          b.addEventListener('click', () => showRange(s.start, s.end, 'stream'));
          return b;
        }))
      : null;

    const a = d.activity.summary;
    // Viewer and chat tiles always; sub / follow / ban tiles only when something happened.
    const tiles = el('div', { className: 'hist-tiles' }, ...[
      ['Average viewers', n0(d.viewers.total?.average)],
      ['Peak', d.viewers.total ? `${n0(d.viewers.total.peak)} at ${time(d.viewers.total.peakAt)}` : '–'],
      ['Time live', d.liveMs ? fmtDur(d.liveMs) : 'Not live'],
      ['Chat messages', n0(d.chat.messages)],
      ['Chatters', n0(d.chat.uniqueChatters)],
      ['New subs', a.subs],
      ['Resubs', a.resubs],
      ['Gifted', a.gifted],
      ['Follows', a.follows],
      ['Raids', a.raids],
      ['Bits', a.bits],
      ['Super Chats', a.superchats],
      ['Bans', a.bans],
      ['Timeouts', a.timeouts],
    ].filter(([, v]) => v !== 0).map(([label, v]) => el('div', { className: 'hist-tile' }, el('span', { textContent: label }), el('b', { textContent: typeof v === 'number' ? n0(v) : v }))));
    if (d.viewers.twitch && d.viewers.youtube) {
      tiles.append(
        el('div', { className: 'hist-tile' }, el('span', { textContent: 'Twitch avg / peak' }), el('b', { textContent: `${n0(d.viewers.twitch.average)} / ${n0(d.viewers.twitch.peak)}` })),
        el('div', { className: 'hist-tile' }, el('span', { textContent: 'YouTube avg / peak' }), el('b', { textContent: `${n0(d.viewers.youtube.average)} / ${n0(d.viewers.youtube.peak)}` })),
      );
    }

    const exportRow = el('div', { className: 'hist-export' }, 'Download as a spreadsheet: ',
      ...['chat', 'activity', 'viewers'].map((k) => el('a', { href: `/api/history/export?kind=${k}&from=${from}&to=${to}`, download: '', textContent: { chat: 'Chat', activity: 'Subs & events', viewers: 'Viewer counts' }[k] })));

    // Tabs: chat, activity, top chatters
    const chatPane = buildChat(d);
    const panes = {
      chat: chatPane.node,
      activity: buildActivity(d.activity.items),
      top: buildTop(d.chat.topChatters),
    };
    const tabBar = el('div', { className: 'hist-tabs', role: 'tablist' });
    const paneBox = el('div', { className: 'hist-pane' });
    const select = (k) => {
      for (const b of tabBar.children) b.classList.toggle('active', b.dataset.k === k);
      paneBox.replaceChildren(panes[k]);
    };
    for (const [k, label] of [['chat', `Chat (${n0(d.chat.messages)})`], ['activity', `Subs & events (${n0(d.activity.items.length)})`], ['top', 'Top chatters']]) {
      const b = el('button', { type: 'button', role: 'tab', textContent: label });
      b.dataset.k = k;
      b.addEventListener('click', () => select(k));
      tabBar.append(b);
    }
    select('chat');

    const chart = buildChart(d, (t) => { select('chat'); chatPane.jumpTo(t); });

    const what = kind === 'stream' ? 'stream' : 'day';
    const clearBtn = el('button', { type: 'button', className: 'danger hist-clear', textContent: `Delete this ${what}` });
    const clearBox = el('div', { className: 'hist-confirm', hidden: true });
    clearBtn.addEventListener('click', () => askClear(from, to, what, clearBox, back));

    body.replaceChildren(...[
      el('div', { className: 'hist-detail-head' }, back, el('h3', { textContent: heading }), clearBtn),
      clearBox, titles, inDay, tiles, chart, exportRow, tabBar, paneBox,
    ].filter(Boolean));
  }

  // Deleting a stream or day: say exactly what goes, offer the spreadsheets first, then delete.
  async function askClear(from, to, what, box, back) {
    box.hidden = true;
    let p;
    try {
      p = await getJson(`/api/history/clear?from=${from}&to=${to}`);
    } catch (err) {
      box.replaceChildren(el('p', { className: 'error', textContent: err.message }));
      box.hidden = false;
      return;
    }
    if (!p.lines) {
      box.replaceChildren(el('p', { textContent: `Nothing is saved for this ${what}.` }));
      box.hidden = false;
      return;
    }
    const f = p.byFolder;
    const parts = [
      f['chat-history'] && `${f['chat-history'].toLocaleString()} chat message${f['chat-history'] === 1 ? '' : 's'}`,
      f['viewer-history'] && `${f['viewer-history'].toLocaleString()} viewer count${f['viewer-history'] === 1 ? '' : 's'}`,
      f.activity && `${f.activity.toLocaleString()} sub, follow and ban event${f.activity === 1 ? '' : 's'}`,
      f['stream-info'] && `${f['stream-info'].toLocaleString()} title change${f['stream-info'] === 1 ? '' : 's'}`,
      f.transcript && `${f.transcript.toLocaleString()} line${f.transcript === 1 ? '' : 's'} of what you said`,
    ].filter(Boolean);
    const no = el('button', { type: 'button', textContent: 'Cancel' });
    const yes = el('button', { type: 'button', className: 'danger', textContent: `Delete this ${what}` });
    no.addEventListener('click', () => { box.hidden = true; });
    yes.addEventListener('click', async () => {
      yes.disabled = no.disabled = true;
      yes.textContent = 'Deleting…';
      try {
        const r = await fetch('/api/history/clear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to }) });
        const out = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(out.error || 'Could not delete.');
        loadInfo();
        back.click(); // back to the month, which no longer lists it
      } catch (err) {
        box.replaceChildren(el('p', { className: 'error', textContent: err.message }));
      }
    });
    box.replaceChildren(
      el('p', {}, el('b', { textContent: 'This deletes for good ' }),
        `everything saved for this ${what}: ${parts.join(', ')} (${fmtBytes(p.bytes)}). It can't be undone.`),
      el('p', { className: 'hist-export' }, 'Keep a copy first: ',
        ...['chat', 'activity', 'viewers'].map((k) => el('a', { href: `/api/history/export?kind=${k}&from=${from}&to=${to}`, download: '', textContent: { chat: 'Chat', activity: 'Subs & events', viewers: 'Viewer counts' }[k] }))),
      el('div', { className: 'row' }, no, yes));
    box.hidden = false;
  }

  // ---------- chart ----------
  function buildChart(d, onPick) {
    const box = el('div', { className: 'hist-chart' });
    const pts = d.points;
    if (!pts.length) {
      box.append(el('p', { className: 'hint', textContent: 'No viewer counts saved for this time (not live, or the app was not running).' }));
      return box;
    }
    // Drawn at the window's real width so labels stay readable on a narrow screen.
    const W = Math.round(Math.max(300, Math.min(1000, (body.clientWidth || 900) - 18))), H = W < 600 ? 170 : 200, L = 44, R = 10, T = 10, B = 24;
    const max = Math.max(1, ...pts.map((p) => p.total ?? 0));
    const top = Math.pow(10, Math.floor(Math.log10(max))) * Math.ceil(max / Math.pow(10, Math.floor(Math.log10(max))));
    const x = (t) => L + ((t - d.from) / (d.to - d.from)) * (W - L - R);
    const y = (v) => T + (1 - v / top) * (H - T - B);
    const gap = d.bucketMs * 2.5;
    const path = (key) => {
      let s = '';
      let lastT = -Infinity;
      for (const p of pts) {
        if (p[key] == null) { lastT = -Infinity; continue; }
        s += `${p.t - lastT > gap ? 'M' : 'L'}${x(p.t).toFixed(1)},${y(p[key]).toFixed(1)} `;
        lastT = p.t;
      }
      return s;
    };
    const both = pts.some((p) => p.twitch != null) && pts.some((p) => p.youtube != null);
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `Viewers over time, peak ${max}`);
    const add = (tag, attrs, text) => {
      const n = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      if (text != null) n.textContent = text;
      svg.append(n);
      return n;
    };
    for (const f of [0, 0.5, 1]) {
      add('line', { x1: L, x2: W - R, y1: y(top * f), y2: y(top * f), class: 'grid' });
      add('text', { x: L - 6, y: y(top * f) + 4, class: 'axis', 'text-anchor': 'end' }, Math.round(top * f).toLocaleString());
    }
    const ticks = W < 600 ? 2 : 5;
    for (let i = 0; i <= ticks; i++) {
      const t = Math.round((d.from + ((d.to - d.from) * i) / ticks) / 60000) * 60000;
      add('text', { x: x(t), y: H - 6, class: 'axis', 'text-anchor': i === 0 ? 'start' : i === ticks ? 'end' : 'middle' },
        d.to - d.from > 2 * 86_400_000 ? dateShort(t) : time(t));
    }
    if (both) {
      add('path', { d: path('twitch'), class: 'ln twitch' });
      add('path', { d: path('youtube'), class: 'ln youtube' });
    }
    add('path', { d: path('total'), class: 'ln total' });
    const cursor = add('line', { y1: T, y2: H - B, class: 'cursor', visibility: 'hidden' });
    const tip = el('div', { className: 'hist-tip', hidden: true });
    const nearest = (evt) => {
      const r = svg.getBoundingClientRect();
      const t = d.from + ((evt.clientX - r.left) / r.width * W - L) / (W - L - R) * (d.to - d.from);
      let best = pts[0];
      for (const p of pts) if (Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
      return best;
    };
    svg.addEventListener('mousemove', (e) => {
      const p = nearest(e);
      cursor.setAttribute('x1', x(p.t));
      cursor.setAttribute('x2', x(p.t));
      cursor.setAttribute('visibility', 'visible');
      tip.hidden = false;
      tip.textContent = `${d.to - d.from > 86_400_000 ? dateShort(p.t) + ' ' : ''}${time(p.t)}: ${n0(p.total)} viewers${both ? ` (Twitch ${n0(p.twitch)}, YouTube ${n0(p.youtube)})` : ''} · click to see chat`;
    });
    svg.addEventListener('mouseleave', () => { cursor.setAttribute('visibility', 'hidden'); tip.hidden = true; });
    svg.addEventListener('click', (e) => onPick(nearest(e).t));
    const legend = el('div', { className: 'hist-legend' },
      el('span', {}, el('i', { className: 'key total' }), both ? 'Total' : 'Viewers'),
      both ? el('span', {}, el('i', { className: 'key twitch' }), 'Twitch') : null,
      both ? el('span', {}, el('i', { className: 'key youtube' }), 'YouTube') : null);
    box.append(legend, svg, tip);
    return box;
  }

  // ---------- chat ----------
  function buildChat(d) {
    const all = d.chat.list;
    const node = el('div', { className: 'hist-chat-wrap' });
    const q = el('input', { type: 'search', placeholder: 'Search words or a name', autocomplete: 'off' });
    const plat = el('select', {}, el('option', { value: '', textContent: 'Both' }), el('option', { value: 'twitch', textContent: 'Twitch' }), el('option', { value: 'youtube', textContent: 'YouTube' }));
    const count = el('span', { className: 'hint' });
    const list = el('div', { className: 'hist-chat' });
    node.append(el('div', { className: 'hist-chat-controls' }, q, plat, count), list);
    if (d.chat.cut) node.prepend(el('p', { className: 'hint', textContent: `Showing the last ${all.length.toLocaleString()} of ${d.chat.messages.toLocaleString()} messages; the spreadsheet download has all of them.` }));
    const STEP = 1500;
    let rows = all;
    let shown = 0;
    const multiDay = d.to - d.from > 86_400_000;
    const line = (m) => {
      const div = el('div', { className: `hist-msg${m.h ? ' hl' : ''}` },
        el('span', { className: 'when', textContent: multiDay ? `${dateShort(m.t)} ${time(m.t)}` : time(m.t), title: new Date(m.t).toLocaleString() }),
        el('span', { className: `src ${m.p}`, textContent: m.p === 'twitch' ? 'T' : 'Y', title: m.p === 'twitch' ? 'Twitch' : 'YouTube' }),
        el('b', { textContent: m.u }),
        m.a ? el('span', { className: 'amt', textContent: m.a }) : null,
        el('span', { className: 'txt', textContent: m.m }));
      div.dataset.t = m.t;
      return div;
    };
    const more = el('button', { type: 'button', className: 'hist-more' });
    more.addEventListener('click', () => renderMore());
    function renderMore() {
      const next = rows.slice(shown, shown + STEP);
      more.remove();
      list.append(...next.map(line));
      shown += next.length;
      if (shown < rows.length) {
        more.textContent = `Show ${Math.min(STEP, rows.length - shown).toLocaleString()} more`;
        list.append(more);
      }
    }
    function apply() {
      const s = q.value.trim().toLowerCase();
      rows = all.filter((m) => (!plat.value || m.p === plat.value) && (!s || m.u.toLowerCase().includes(s) || m.m.toLowerCase().includes(s)));
      shown = 0;
      list.replaceChildren();
      count.textContent = `${rows.length.toLocaleString()} message${rows.length === 1 ? '' : 's'}`;
      if (!rows.length) list.append(el('p', { className: 'hint hist-empty', textContent: all.length ? 'No messages match.' : 'No chat saved for this time.' }));
      else renderMore();
    }
    let typing;
    q.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(apply, 200); });
    plat.addEventListener('change', apply);
    apply();
    return {
      node,
      jumpTo(t) {
        if (q.value || plat.value) { q.value = ''; plat.value = ''; apply(); }
        let idx = rows.findIndex((m) => m.t >= t);
        if (idx < 0) idx = rows.length - 1;
        if (idx < 0) return;
        while (shown <= idx) renderMore();
        const target = list.children[idx];
        target?.scrollIntoView({ block: 'center' });
        target?.classList.add('flash');
        setTimeout(() => target?.classList.remove('flash'), 1600);
      },
    };
  }

  // ---------- activity ----------
  function buildActivity(items) {
    if (!items.length) return el('p', { className: 'hint hist-empty', textContent: 'No subs, gifts, follows, raids or bans saved for this time.' });
    const rows = [...items].sort((a, b) => a.time - b.time).map((a) => el('tr', { className: `${a.kind}` },
      el('td', { className: 'when', textContent: time(a.time), title: new Date(a.time).toLocaleString() }),
      el('td', {}, el('span', { className: `src ${a.platform}`, textContent: a.platform === 'twitch' ? 'T' : 'Y' })),
      el('td', { className: 'what', textContent: `${KINDS[a.kind]?.[0] ?? ''} ${kindLabel(a)}` }),
      el('td', { className: 'who', textContent: a.user }),
      el('td', { className: 'who', textContent: a.kind === 'gift' || a.kind === 'gift-upgrade' ? a.recipient || '' : '' }),
      el('td', { textContent: a.tier || '' }),
      el('td', { className: 'detail' }, actDetail(a), a.message ? el('div', { className: 'msg', textContent: a.message }) : null)));
    return el('div', { className: 'hist-table-wrap' }, el('table', { className: 'hist-table' },
      el('thead', {}, el('tr', {}, ...['When', '', 'What', 'Who', 'Got it', 'Tier', 'Details'].map((h) => el('th', { textContent: h })))),
      el('tbody', {}, ...rows)));
  }

  function buildTop(top) {
    if (!top.length) return el('p', { className: 'hint hist-empty', textContent: 'No chat saved for this time.' });
    return el('ol', { className: 'hist-top' }, ...top.map((c) => el('li', {},
      el('span', { className: `src ${c.platform}`, textContent: c.platform === 'twitch' ? 'T' : 'Y' }),
      el('b', { textContent: c.user }), ` ${c.messages.toLocaleString()} message${c.messages === 1 ? '' : 's'}`)));
  }

  buildWindow();
})();
