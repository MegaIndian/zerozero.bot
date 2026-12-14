// Pop-outs: Chat and Activity, each in a window of its own, to put anywhere on your
// screens while the main window is minimized. The same page at /?popout=chat or
// /?popout=activity shows only that panel, live from the same feed.
//
// The main window and its pop-outs talk over a BroadcastChannel: a pop-out says when it
// opens and closes, so the main window can show "Chat is popped out · Bring back" in its
// place; Bring back asks the pop-out to close. In the desktop app (desktop/main.mjs) a
// pop-out is a window of its own that remembers where it was and can stay on top.
//
// Game overlay (Chat, desktop app only): the Chat pop-out sits over a game, see-through,
// with no frame, always on top, and clicks go through it to the game. The app opens that
// window with ?game=1&opacity=N. A small control in its corner takes the mouse while the
// cursor is over it (the app watches where the cursor is), to change the background or switch it off; so do a global hotkey (set in
// Channels / settings) and the tray menu. In a browser it can't be click-through, so
// /?popout=chat&seethrough=40 only gives the see-through look, e.g. for an OBS Browser Source.
(() => {
  const params = new URLSearchParams(location.search);
  if (params.has('overlay') || params.has('chat')) return; // ?chat= is already a window of its own

  const PANELS = { chat: 'Chat', activity: 'Activity' };
  const mine = Object.hasOwn(PANELS, params.get('popout')) ? params.get('popout') : null;
  const desktop = window.zzbDesktop ?? null; // desktop/preload.cjs
  const channel = 'BroadcastChannel' in window ? new BroadcastChannel('zzb-popout') : null;
  const post = (msg) => channel?.postMessage(msg);
  const el = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids.filter((k) => k != null && k !== ''));
    return n;
  };

  // Where a browser pop-out last was (the desktop app keeps this itself, with the monitor).
  const BOUNDS_KEY = (panel) => `zzb-popout-${panel}`;
  const readBounds = (panel) => {
    try { return JSON.parse(localStorage.getItem(BOUNDS_KEY(panel)) || 'null'); } catch { return null; }
  };
  // Game overlay background, 0-100 (%).
  const DEFAULT_OPACITY = 40;
  const opacityOf = (v) => {
    const n = Math.round(Number(v));
    return v != null && v !== '' && Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : DEFAULT_OPACITY;
  };
  const setAlpha = (pct) => document.documentElement.style.setProperty('--go-alpha', String(pct / 100));

  if (mine) inPopout(mine);
  else inMain();

  // ---------- the pop-out window ----------
  function inPopout(panel) {
    const bar = document.getElementById('bar');
    bar.querySelector('h1').textContent = PANELS[panel];
    bar.querySelector('.crumb').textContent = panel === 'chat' ? 'Twitch + YouTube' : 'Subs, gifts, follows and bans';

    // The see-through look, for the desktop Game overlay and for a browser (?seethrough=40).
    const seeThrough = panel === 'chat' && !desktop && params.has('seethrough');
    const game = panel === 'chat' && Boolean(desktop?.setOverlay) && params.get('game') === '1';
    if (seeThrough || game) {
      document.body.classList.add('game-overlay');
      setAlpha(opacityOf(params.get(seeThrough ? 'seethrough' : 'opacity')));
    }
    // A view only (OBS Browser Source): no tools, and it doesn't count as Chat being popped out.
    if (seeThrough) return;

    const tools = el('div', { className: 'popout-tools' });
    if (game) gameControl();
    else if (panel === 'chat') tools.append(overlayButton());
    if (desktop?.setAlwaysOnTop) {
      const box = el('input', { type: 'checkbox', id: 'popout-on-top' });
      desktop.getAlwaysOnTop().then((on) => { box.checked = Boolean(on); }).catch(() => {});
      box.addEventListener('change', () => desktop.setAlwaysOnTop(box.checked));
      tools.append(el('label', { className: 'toggle', title: 'Keep this window in front of other windows' },
        box, el('span', { className: 'switch', ariaHidden: 'true' }), 'Always on top'));
    }
    const back = el('button', {
      type: 'button',
      id: 'popout-back',
      textContent: 'Bring back',
      title: `Close this window and put ${PANELS[panel]} back in the main window`,
    });
    back.addEventListener('click', closeSelf);
    tools.append(back);
    bar.append(tools);

    const hello = () => post({ type: 'open', panel });
    hello();
    if (channel) {
      channel.onmessage = (e) => {
        const m = e.data || {};
        if (m.type === 'who') hello();
        else if (m.type === 'bring-back' && m.panel === panel) closeSelf();
      };
    }
    addEventListener('pagehide', () => {
      saveBounds();
      post({ type: 'closed', panel });
    });

    // A browser can't say when a window moves, so look now and then.
    function saveBounds() {
      if (desktop) return;
      try {
        localStorage.setItem(BOUNDS_KEY(panel), JSON.stringify({
          x: screenX, y: screenY, width: innerWidth, height: innerHeight,
        }));
      } catch {}
    }
    if (!desktop) {
      addEventListener('resize', saveBounds);
      setInterval(saveBounds, 2000);
    }

    // The Game overlay button in a normal Chat pop-out.
    function overlayButton() {
      const btn = el('button', { type: 'button', id: 'popout-overlay', textContent: 'Game overlay' });
      if (desktop?.setOverlay) {
        btn.title = 'See-through and click-through, on top of your game';
        desktop.getOverlay?.().then((o) => {
          if (o?.hotkey) btn.title += `. ${o.hotkey} turns it on and off from inside the game.`;
        }).catch(() => {});
        btn.addEventListener('click', () => desktop.setOverlay(true));
        return btn;
      }
      // A browser can't let clicks through a window: say so, and offer the see-through link for OBS.
      const link = `${location.origin}/?popout=chat&seethrough=${DEFAULT_OPACITY}`;
      const copy = el('button', { type: 'button', textContent: 'Copy link' });
      copy.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(link); copy.textContent = 'Copied'; } catch { copy.textContent = 'Select it'; }
        setTimeout(() => (copy.textContent = 'Copy link'), 1500);
      });
      const note = el('div', { className: 'go-note', id: 'go-note', hidden: true },
        el('p', { textContent: 'A see-through chat you can click through, on top of your game, needs the zerozero.bot desktop app.' }),
        el('p', { textContent: 'For a see-through chat in OBS, add a Browser Source with this link (seethrough=0–100 sets the background):' }),
        el('code', { textContent: link }), copy);
      btn.title = 'Click-through over a game needs the desktop app';
      btn.setAttribute('aria-expanded', 'false');
      btn.addEventListener('click', () => {
        note.hidden = !note.hidden;
        btn.setAttribute('aria-expanded', String(!note.hidden));
      });
      document.getElementById('main').append(note);
      return btn;
    }

    // The control in the corner of the Game overlay. Clicks pass through the rest of the
    // window; while the mouse is over this, the window takes it, so it can be clicked.
    function gameControl() {
      const opacity = opacityOf(params.get('opacity'));
      const range = el('input', { type: 'range', min: '0', max: '100', step: '5', value: String(opacity), ariaLabel: 'Background' });
      const pct = el('output', { textContent: `${opacity}%` });
      const off = el('button', { type: 'button', textContent: 'Turn off', title: 'Back to a normal window you can click' });
      const key = el('small', { className: 'go-key' });
      const ctl = el('div', { className: 'go-ctl', id: 'go-ctl' },
        el('span', { className: 'go-pill', textContent: 'Overlay' }),
        el('div', { className: 'go-more' },
          el('b', { textContent: 'Game overlay' }),
          el('label', { className: 'go-range' }, 'Background', range, pct),
          key, off));
      document.body.append(ctl);

      range.addEventListener('input', () => {
        const n = opacityOf(range.value);
        pct.textContent = `${n}%`;
        setAlpha(n);
        desktop.setOverlayOpacity?.(n);
      });
      off.addEventListener('click', () => desktop.setOverlay(false));
      desktop.getOverlay?.().then((o) => {
        // The saved opacity wins over the address (a reload keeps the address it opened with).
        if (o?.opacity != null) {
          const n = opacityOf(o.opacity);
          range.value = String(n);
          pct.textContent = `${n}%`;
          setAlpha(n);
        }
        key.textContent = o?.hotkey ? (o.hotkeyOk ? `${o.hotkey} turns it on and off` : `${o.hotkey} isn't working: ${o.hotkeyNote}`) : '';
      }).catch(() => {});

      // The app watches the cursor: over the control, the window takes clicks and the control
      // opens; anywhere else, clicks go through to the game. It needs to know where it is.
      const report = () => {
        const r = ctl.getBoundingClientRect();
        desktop.setControlRect?.({ x: r.left, y: r.top, width: r.width, height: r.height });
      };
      new ResizeObserver(report).observe(ctl);
      addEventListener('resize', report);
      report();
      desktop.onOverlayHover?.((over) => ctl.classList.toggle('open', over));
    }

    function closeSelf() {
      post({ type: 'closed', panel });
      window.close();
      // A tab the browser won't let a page close (opened by hand, not by Pop out).
      setTimeout(() => {
        if (window.closed) return;
        back.textContent = 'Close this tab to bring it back';
        back.disabled = true;
      }, 300);
    }

    // Activity switched off in this profile: nothing to show, so the window goes.
    if (panel === 'activity') {
      const check = (s) => {
        if (s?.features?.some((f) => f.id === 'activity' && !f.on)) closeSelf();
      };
      fetch('/api/profiles').then((r) => r.json()).then(check).catch(() => {});
      window.addEventListener('zzb-event', (e) => { if (e.detail.type === 'profile') check(e.detail); });
    }
  }

  // ---------- the main window ----------
  function inMain() {
    const popped = new Set();
    const handles = {}; // browser windows we opened, to close and to watch
    const restoreTimers = {};

    function open(panel) {
      if (!PANELS[panel]) return;
      const b = readBounds(panel) || {};
      const width = Math.max(280, Math.round(b.width || (panel === 'chat' ? 420 : 900)));
      const height = Math.max(240, Math.round(b.height || 720));
      const features = [`popup`, `width=${width}`, `height=${height}`];
      if (Number.isFinite(b.x) && Number.isFinite(b.y)) features.push(`left=${Math.round(b.x)}`, `top=${Math.round(b.y)}`);
      // The desktop app catches this and makes a window of its own (window.open gives null there).
      const w = window.open(`/?popout=${panel}`, `zzb-popout-${panel}`, features.join(','));
      if (w) {
        handles[panel] = w;
        try { w.focus(); } catch {}
      }
      if (w || desktop) setPopped(panel, true);
    }

    function bringBack(panel) {
      post({ type: 'bring-back', panel });
      desktop?.closePopout?.(panel);
      try { handles[panel]?.close(); } catch {}
      setPopped(panel, false);
    }

    function note(panel) {
      const b = el('button', { type: 'button', textContent: 'Bring back' });
      b.addEventListener('click', () => bringBack(panel));
      const n = el('div', { className: 'popped-note', role: 'status' },
        el('span', { textContent: `${PANELS[panel]} is popped out` }), ' · ', b);
      n.dataset.panel = panel;
      return n;
    }

    function setPopped(panel, on) {
      clearTimeout(restoreTimers[panel]);
      if (on === popped.has(panel)) return;
      if (on) popped.add(panel);
      else popped.delete(panel);
      document.body.classList.toggle(`${panel}-popped`, on);
      if (panel === 'chat') {
        document.querySelector('#main > .popped-note[data-panel="chat"]')?.remove();
        if (on) document.getElementById('bar').after(note('chat'));
        else {
          const chat = document.getElementById('chat');
          chat.scrollTop = chat.scrollHeight;
        }
      } else if (panel === 'activity') {
        const dlg = document.getElementById('activity');
        if (!dlg) return;
        dlg.querySelector('.popped-note')?.remove();
        dlg.classList.toggle('popped', on);
        if (on) dlg.querySelector('.dlg-head').after(note('activity'));
      }
    }

    // A pop-out closed: put the panel back, unless it was only reloading (a profile switch).
    function closedSoon(panel) {
      clearTimeout(restoreTimers[panel]);
      restoreTimers[panel] = setTimeout(() => setPopped(panel, false), 1500);
    }

    if (channel) {
      channel.onmessage = (e) => {
        const m = e.data || {};
        if (!PANELS[m.panel]) return;
        if (m.type === 'open') setPopped(m.panel, true);
        else if (m.type === 'closed') closedSoon(m.panel);
      };
      post({ type: 'who' }); // pop-outs still open from before this page loaded
    }
    // Browser windows we opened ourselves: notice a close even if the message is missed.
    setInterval(() => {
      for (const [panel, w] of Object.entries(handles)) {
        if (w.closed) {
          delete handles[panel];
          if (popped.has(panel)) closedSoon(panel);
        }
      }
    }, 1000);

    // The Chat pop-out button, in the header (hidden on phone-width screens with the header).
    const bar = document.getElementById('bar');
    if (bar) {
      const btn = el('button', {
        type: 'button',
        id: 'popout-chat',
        className: 'popout-btn',
        textContent: '↗ Pop out',
        title: 'Open Chat in its own window, to move anywhere on your screens',
      });
      btn.dataset.panel = 'chat';
      btn.addEventListener('click', () => open('chat'));
      bar.append(btn);
    }

    if (desktop?.getOverlayHotkey) overlayHotkeySetting();

    window.zzbPopout = { open, bringBack, isPopped: (panel) => popped.has(panel) };
  }

  // ---------- the Game overlay hotkey, in Channels (settings), desktop app only ----------
  function overlayHotkeySetting() {
    const form = document.getElementById('settings-form');
    if (!form) return;
    const KEY_NAMES = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', PageUp: 'PageUp', PageDown: 'PageDown', Home: 'Home', End: 'End', Insert: 'Insert', Delete: 'Delete', Space: 'Space' };
    const keyName = (e) => {
      const c = e.code;
      if (/^Key[A-Z]$/.test(c)) return c.slice(3);
      if (/^Digit\d$/.test(c)) return c.slice(5);
      if (/^Numpad\d$/.test(c)) return `Num${c.slice(6)}`;
      if (/^F\d{1,2}$/.test(c)) return c;
      return KEY_NAMES[c] ?? null;
    };
    const rec = el('button', { type: 'button', className: 'hk-record', id: 'go-hotkey', textContent: '…' });
    const reset = el('button', { type: 'button', textContent: 'Default' });
    const warn = el('div', { className: 'hk-warn', hidden: true });
    const section = el('div', { className: 'go-setting' },
      el('h2', { textContent: 'Game overlay hotkey' }),
      el('p', { className: 'hint', textContent: 'Turns the Chat pop-out\'s Game overlay (see-through, clicks go to your game) on and off from any program, games included. The tray menu has it too.' }),
      el('div', { className: 'go-hk-row' }, rec, reset), warn);
    form.querySelector('.row')?.before(section);

    let current = null; // { combo, ok, note, default }
    let recording = false;
    const show = (parts, kind = '') => {
      const list = (Array.isArray(parts) ? parts : [parts]).filter(Boolean);
      warn.hidden = !list.length;
      warn.className = `hk-warn ${kind}`;
      warn.replaceChildren(...list);
    };
    const label = () => { rec.textContent = current?.combo || 'Click, then press the keys'; };
    async function refresh() {
      current = await desktop.getOverlayHotkey();
      label();
      reset.hidden = !current || current.combo === current.default;
      if (!current.ok) { show(current.note, 'bad'); return; }
      try { await check(current.combo, true); } catch { show(''); }
    }
    // What else uses the combo: zerozero.bot's OBS hotkeys (not allowed) and OBS's own (warned).
    async function check(combo, quiet) {
      const r = await fetch('/api/hotkeys/check', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ combo, id: 'game-overlay' }),
      });
      const c = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(c.error || 'Could not check that key combo.');
      if (c.taken) show(`${c.combo}: ${c.taken}`, 'bad');
      else if (c.obs?.length) show([el('b', { textContent: `OBS also uses ${c.combo}: ` }), `${c.obs.join('; ')}. Both will react to it.`, c.note ? el('small', { textContent: ` ${c.note}` }) : ''], quiet ? '' : 'bad');
      else show(quiet ? '' : `${c.combo} is free${c.note ? `. ${c.note}` : '.'}`);
      return c;
    }
    async function use(combo, anyway = false) {
      try {
        const c = await check(combo, false);
        if (c.taken) { label(); return; }
        // OBS reacts to it too: only on a second, deliberate yes (like the OBS hotkeys).
        if (c.obs?.length && !anyway) {
          const yes = el('button', { type: 'button', textContent: 'Use it anyway' });
          yes.addEventListener('click', () => use(c.combo, true));
          warn.append(el('br'), yes);
          label();
          return;
        }
        const r = await desktop.setOverlayHotkey(c.combo);
        if (!r?.ok) { show(r?.error || 'That key combo could not be set.', 'bad'); label(); return; }
        current = r;
        label();
        reset.hidden = current.combo === current.default;
        if (!c.obs?.length) show(`Saved: ${c.combo} turns Game overlay on and off.`);
      } catch (err) {
        show(err.message, 'bad');
        label();
      }
    }
    rec.addEventListener('click', () => {
      recording = true;
      rec.classList.add('recording');
      rec.textContent = 'Press the keys now…';
      rec.focus();
    });
    rec.addEventListener('blur', () => {
      if (!recording) return;
      recording = false;
      rec.classList.remove('recording');
      label();
    });
    rec.addEventListener('keydown', (e) => {
      if (!recording) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape' && !e.ctrlKey && !e.altKey) { rec.blur(); return; }
      const key = keyName(e);
      if (!key) return; // just a modifier so far
      recording = false;
      rec.classList.remove('recording');
      const combo = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Win', key].filter(Boolean).join('+');
      rec.textContent = combo;
      use(combo);
    });
    reset.addEventListener('click', () => current && use(current.default));
    document.getElementById('open-settings')?.addEventListener('click', () => refresh().catch(() => {}));
    refresh().catch(() => {});
  }
})();
