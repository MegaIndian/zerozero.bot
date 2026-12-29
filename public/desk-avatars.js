// IRC only supplies account IDs. Share one lookup across repeated messages
// and batch new speakers, including when the desk replays recent chat.
(() => {
  const cache = new Map();
  const pending = new Map();
  let timer;

  async function flush() {
    const batch = Array.from(pending).slice(0, 100);
    const query = new URLSearchParams();
    for (const [id] of batch) {
      pending.delete(id);
      query.append('id', id);
    }
    timer = pending.size ? setTimeout(flush, 150) : null;
    let photos = {};
    try {
      const res = await fetch('/api/twitch/avatars?' + query, { signal: AbortSignal.timeout(10000) });
      if (res.ok) photos = await res.json();
    } catch {
      // Leave the colored icon in place and retry on a later message.
    }
    for (const [id, entry] of batch) {
      entry.until = Date.now() + (photos[id] ? 3600000 : 60000);
      entry.resolve(photos[id]);
    }
  }

  function twitchPhoto(id) {
    const saved = cache.get(id);
    if (saved && saved.until > Date.now()) return saved.photo;
    const entry = { until: Infinity };
    entry.photo = new Promise(resolve => { entry.resolve = resolve; });
    cache.set(id, entry);
    if (cache.size > 1000) cache.delete(cache.keys().next().value);
    pending.set(id, entry);
    timer ??= setTimeout(flush, 150);
    return entry.photo;
  }

  async function load(row, msg, img) {
    const url = msg.platform === 'twitch' && /^[0-9]{1,20}$/.test(msg.userId)
      ? await twitchPhoto(msg.userId) : msg.avatarUrl;
    if ((img && !img.isConnected) || typeof url !== 'string' || !url.startsWith('https://')) {
      img?.remove();
      return;
    }
    const attached = !!img;
    img ??= document.createElement('img');
    img.className = 'chat-avatar';
    img.decoding = 'async';
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => img.remove();
    img.onload = () => {
      if (!attached) row.appendChild(img);
      row.classList.add('has-avatar');
    };
    img.src = url;
  }

  // Observe the image slot, so compact mode and hidden tabs need no lookups.
  if (typeof IntersectionObserver === 'undefined') {
    window.showChatAvatar = load;
    return;
  }
  const waiting = new WeakMap();
  const observer = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      const msg = waiting.get(target);
      waiting.delete(target);
      if (msg && target.isConnected) void load(target.parentNode, msg, target);
    }
  }, { root: document.getElementById('chat'), rootMargin: '240px 0px' });
  window.showChatAvatar = (row, msg) => {
    if (!msg.avatarUrl && !(msg.platform === 'twitch' && msg.userId)) return;
    const img = document.createElement('img');
    img.className = 'chat-avatar';
    img.alt = '';
    row.appendChild(img);
    waiting.set(img, msg);
    observer.observe(img);
  };
  new MutationObserver(records => {
    for (const record of records) for (const row of record.removedNodes) {
      const img = row.querySelector?.('.chat-avatar');
      if (img && !img.isConnected && waiting.has(img)) observer.unobserve(img);
    }
  }).observe(document.getElementById('chat'), { childList: true });
})();
