// Render only the message's direct text nodes. Keep badges, native Twitch
// emotes, controls and the original message used by moderation/search intact.
(() => {
  const params = new URLSearchParams(location.search);
  if (['overlay', 'chat', 'popout'].some(key => params.has(key))) return;
  const chat = document.getElementById('chat');
  const sets = new Map();
  window.chatEmotes = new Map();
  let enabled = false;
  let profile;
  let channel;

  function render(row, emotes) {
    if (row.classList.contains('removed')) return;
    for (const node of [...row.childNodes]) {
      if (node.nodeType !== 3 || !node.data.trim()) continue;
      const parts = node.data.split(/(\s+)/);
      let changed = false;
      for (let i = 0; i < parts.length; i += 2) {
        const code = parts[i];
        const url = emotes.get(code);
        if (!url) continue;
        const img = document.createElement('img');
        img.className = 'emote chat-emote';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.alt = img.title = code;
        img.onerror = () => img.replaceWith(code);
        img.src = url;
        parts[i] = img;
        changed = true;
      }
      if (changed) node.replaceWith(...parts);
    }
  }

  function restore(row) {
    for (const img of row.querySelectorAll('img.chat-emote')) img.replaceWith(img.alt);
  }

  function load(id) {
    const previous = sets.get(id);
    if (previous && previous.until > Date.now()) return previous.emotes;
    const entry = { until: Infinity, emotes: previous?.emotes };
    sets.set(id, entry);
    const query = id ? '?chat=' + encodeURIComponent(id) : '';
    fetch('/api/chat/emotes' + query).then(async response => {
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (sets.get(id) !== entry) return;
      entry.emotes = new Map([...data.global, ...data.channel]);
      entry.until = Date.now() + (data.partial ? 60_000 : 15 * 60_000);
      if (!id) {
        window.chatEmotes = entry.emotes;
        window.dispatchEvent(new Event('chat-emotes-ready'));
      }
      for (const row of chat.children) {
        const detail = window.chatRowData?.get(row);
        if (detail?.msg.platform !== 'twitch' || detail.msg.hidden || (detail.from?.id || '') !== id) continue;
        restore(row);
        render(row, entry.emotes);
      }
    }).catch(() => { entry.until = Date.now() + 60_000; });
    return entry.emotes;
  }

  function configure(on, nextProfile) {
    if (['lean','game'].includes(document.body?.dataset?.resourceMode)) on = false;
    if (enabled === on && profile === nextProfile) return;
    enabled = on;
    profile = nextProfile;
    sets.clear();
    window.chatEmotes = new Map();
    window.dispatchEvent(new Event('chat-emotes-ready'));
    if (enabled) load('');
    for (const row of chat.children) {
      restore(row);
      const detail = window.chatRowData?.get(row);
      if (enabled && detail?.msg.platform === 'twitch' && detail.from) load(detail.from.id);
    }
  }

  window.addEventListener('chat-row', ({ detail: { row, msg, from } }) => {
    if (!enabled || msg.platform !== 'twitch' || msg.hidden) return;
    const emotes = load(from?.id || '');
    if (emotes) render(row, emotes);
  });
  window.addEventListener('chat-tools', ({ detail }) => configure(detail.enabled, detail.profile));
  window.addEventListener('zzb-event', ({ detail: ev }) => {
    if (ev.type === 'other-chats') {
      const active = new Set(ev.chats.map(c => c.id));
      for (const id of sets.keys()) if (id && !active.has(id)) sets.delete(id);
    }
    if (ev.type !== 'status' || ev.platform !== 'twitch') return;
    if (ev.state !== 'off' && !ev.detail?.startsWith('#')) return;
    if (enabled && channel !== undefined && channel !== ev.detail) {
      sets.delete('');
      window.chatEmotes = new Map();
      load('');
    }
    channel = ev.detail;
  });
  window.addEventListener('resource-mode', () => configure(!!window.chatToolsEnabled,window.chatProfile));
  if (window.chatToolsEnabled) configure(true, window.chatProfile);
})();
