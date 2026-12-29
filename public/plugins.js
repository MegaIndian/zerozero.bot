(() => {
  const params = new URLSearchParams(location.search);
  if (['overlay', 'chat', 'popout'].some(key => params.has(key))) return;
  const desk = document.getElementById('desk');
  const chat = document.getElementById('chat');
  const rows = new WeakMap();
  const viewers = new Map();
  let scene = 'Disconnected';
  let enabled = false;
  let generation = 0;
  let active = [];

  function matches({ match }, message) {
    return !match || ((!match.platform || match.platform === message.platform)
      && (!match.badge || message.badges?.includes(match.badge))
      && (!match.contains || message.text.toLowerCase().includes(match.contains.toLowerCase())));
  }

  function decorate(row, message) {
    for (const plugin of active) {
      const { manifest } = plugin;
      const { style } = manifest;
      if (!style) continue;
      const start = performance.now();
      const matched = matches(manifest, message);
      measure(plugin,start);
      if (!matched) continue;
      if (style.accent) row.style.setProperty('--plugin-accent', style.accent);
      if (style.label) {
        const label = document.createElement('span');
        label.className = 'plugin-label';
        label.textContent = style.label;
        row.querySelector('.head').append(label);
      }
      break;
    }
  }

  function measure(plugin, start) {
    const elapsed = performance.now() - start;
    plugin.total += elapsed;
    plugin.calls++;
    plugin.max = Math.max(plugin.max, elapsed);
  }
  window.pluginUsage = () => active.map(({manifest,total,calls,max}) => ({name:manifest.name,total,calls,max}));
  let frame;
  function refresh() {
    if (frame || !active.some(p => p.output)) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      let messages;
      for (const plugin of active) {
        const { manifest, output } = plugin;
        if (!output) continue;
        const start = performance.now();
        const metric = manifest.widget.metric;
        if (metric === 'obs') output.textContent = scene;
        else if (metric === 'viewers') output.textContent = viewers.size ? [...viewers.values()].reduce((a, b) => a + b, 0) : '—';
        else {
          messages ??= Array.from(chat.children).filter(row => !row.classList.contains('removed'))
            .map(row => rows.get(row)).filter(Boolean);
          const found = messages.filter(m => matches(manifest, m));
          output.textContent = metric === 'matches' ? found.length : found.at(-1)?.user ?? '—';
        }
        measure(plugin,start);
      }
    });
  }

  window.pluginChatRow = (row, msg) => {
    if (!active.length || msg.otherChannel) return;
    const message = { user: msg.user, badges: msg.badges, platform: msg.platform,
      text: window.chatRowData?.get(row)?.text ?? (msg.parts || []).map(p => p.text || p.alt).join('') };
    rows.set(row, message);
    decorate(row, message);
    refresh();
  };

  window.applyPlugins = state => {
    generation++;
    for (const p of active) p.output?.parentElement.remove();
    active = [];
    if (enabled) {
      for (const { enabled: on, manifest } of state.plugins) {
        if (!on) continue;
        const plugin = { manifest, calls:0, total:0, max:0 };
        if (manifest.widget) {
          const card = document.createElement('section');
          card.className = 'plugin-card';
          const title = document.createElement('strong');
          title.textContent = manifest.widget.title;
          plugin.output = document.createElement('div');
          card.append(title, plugin.output);
          desk.append(card);
        }
        active.push(plugin);
      }
    }
    for (const row of chat.children) {
      const detail = window.chatRowData?.get(row);
      if (!rows.has(row)) {
        if (active.length && detail && !detail.from) window.pluginChatRow(row, detail.msg);
        continue;
      }
      row.style.removeProperty('--plugin-accent');
      row.querySelector('.plugin-label')?.remove();
      if (active.length) decorate(row, rows.get(row));
      else rows.delete(row);
    }
    refresh();
  };

  async function reload() {
    if (!enabled) return;
    const request = ++generation;
    try {
      const res = await fetch('/api/plugins');
      const state = await res.json();
      if (request === generation) window.applyPlugins(res.ok ? state : { plugins: [] });
    } catch { /* Reconnect will request the current state. */ }
  }
  window.setPluginsEnabled = on => {
    enabled = on;
    document.getElementById('open-plugins').hidden = !on;
    if (on) reload();
    else {
      document.getElementById('plugin-editor')?.close();
      window.applyPlugins({ plugins: [] });
    }
  };
  window.addEventListener('zzb-event', ({ detail: ev }) => {
    if (ev.type === 'plugins') return reload();
    if (ev.type === 'obs') scene = ev.status === 'connected' ? ev.current || 'Connected' : 'Disconnected';
    else if (ev.type === 'viewers') {
      if (ev.count == null) viewers.delete(ev.platform);
      else viewers.set(ev.platform, ev.count);
    } else if (ev.type !== 'moderation') return;
    refresh();
  });
  window.addEventListener('zzb-disconnected', () => {
    viewers.clear();
    scene = 'Disconnected';
    refresh();
  });
})();
