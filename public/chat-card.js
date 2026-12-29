// Private, main-desk history. Never mix another channel's rows with the
// streamer's saved messages, or identify two accounts by display name alone.
(() => {
  const params = new URLSearchParams(location.search);
  if (['overlay', 'popout', 'chat'].some(key => params.has(key))) return;
  const chat = document.getElementById('chat');
  const dialog = document.createElement('dialog');
  dialog.id = 'chat-person';
  dialog.setAttribute('aria-labelledby', 'chat-person-name');
  dialog.innerHTML = '<header><div class="picture"></div><div class="identity"><h2 id="chat-person-name"></h2>' +
    '<small></small><div class="roles"></div></div><button type="button" class="close-card">Close</button></header>' +
    '<div class="person-actions"></div><div class="person-search"><strong>Chat history</strong>' +
    '<input type="search" placeholder="Search messages" aria-label="Search this person’s messages"></div>' +
    '<p class="person-status" role="status"></p><ol></ol>';
  document.body.append(dialog);
  const find = selector => dialog.querySelector(selector);
  const search = find('input');
  const list = find('ol');
  const actions = find('.person-actions');
  let current;
  function element(tag, text) {
    const el = document.createElement(tag);
    el.textContent = text;
    return el;
  }
  function close() {
    current?.controller.abort();
    current = null;
    dialog.close();
    search.value = '';
    list.replaceChildren();
    actions.replaceChildren();
    find('.picture').replaceChildren();
    find('h2').textContent = find('small').textContent = find('.roles').textContent = find('.person-status').textContent = '';
  }
  find('.close-card').onclick = close;
  dialog.oncancel = close;
  dialog.onclose = () => { if (current && !dialog.open) close(); };
  window.addEventListener('chat-concealed', close);
  window.addEventListener('chat-tools', ({ detail }) => {
    if (!detail.enabled || (current && current.profile !== detail.profile)) close();
  });

  function matches(d) {
    if (!d || !current || d.from?.id !== current.detail.from?.id) return false;
    const { msg } = current.detail;
    return msg.platform === d.msg.platform && (msg.userId || d.msg.userId
      ? !!msg.userId && d.msg.userId === msg.userId
      : d.msg.user === msg.user);
  }

  function render() {
    if (!current) return;
    const messages = [];
    const liveTimes = new Set();
    for (const row of chat.children) {
      const d = window.chatRowData.get(row);
      if (!matches(d)) continue;
      liveTimes.add(d.msg.time);
      if (d.ignored || d.msg.hidden || row.classList.contains('removed')) {
        current.blocked.add(d.msg.time);
        continue;
      }
      messages.push({ time: d.msg.time, text: d.text });
    }
    for (const saved of current.saved) {
      if (liveTimes.has(saved.time) || current.blocked.has(saved.time) || window.chatTextIgnored?.(saved.text)) continue;
      messages.push(saved);
    }
    const query = search.value.trim().toLowerCase();
    const shown = messages.filter(m => m.text.toLowerCase().includes(query)).sort((a, b) => b.time - a.time);
    find('.person-status').textContent = shown.length + (shown.length === 1 ? ' message' : ' messages') + ' · ' + current.status;
    const top = list.scrollTop;
    list.replaceChildren(...shown.map(m => {
      const item = document.createElement('li');
      const date = new Date(m.time);
      const time = element('time', date.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }));
      time.title = date.toLocaleString();
      item.append(time, element('span', m.text));
      if (m.byName) item.append(element('small', 'Matched by name only'));
      return item;
    }));
    list.scrollTop = top;
  }
  search.oninput = () => { list.scrollTop = 0; render(); };
  window.addEventListener('chat-row', ({ detail }) => {
    if (matches(detail)) queueMicrotask(render);
  });
  window.addEventListener('zzb-event', ({ detail }) => {
    if (!current) return;
    if (detail.type === 'moderation' || (detail.type === 'other-chat' && detail.event?.type === 'moderation')) {
      if (current.detail.row.classList.contains('removed')) close();
      else render();
    }
  });

  function action(label, fn) {
    const button = element('button', label);
    button.type = 'button';
    button.onclick = () => { close(); fn(); };
    actions.append(button);
  }

  window.openChatCard = async detail => {
    const { msg, from, row } = detail;
    if (!window.chatToolsEnabled || document.body.classList.contains('ct-private') || detail.ignored || msg.hidden || row.classList.contains('removed')) return;
    if (current) close();
    const person = { platform: msg.platform, user: msg.user, userId: msg.userId };
    const supported = msg.platform === 'twitch' || msg.platform === 'youtube';
    const state = current = {
      detail, saved: [], blocked: new Set(), controller: new AbortController(), profile: window.chatProfile,
      status: from ? 'This chat only' : 'Loading saved messages…',
    };
    const platform = { twitch: 'Twitch', youtube: 'YouTube', kick: 'Kick', tiktok: 'TikTok' }[msg.platform] || msg.platform;
    find('h2').textContent = msg.user;
    find('small').textContent = platform + (msg.userId ? ' · ID ' + msg.userId : '');
    find('.roles').textContent = (msg.badges || []).join(' · ');
    const image = row.querySelector('img.chat-avatar');
    const picture = find('.picture');
    picture.textContent = Array.from(msg.user)[0] || '?';
    if (image) picture.replaceChildren(image.cloneNode());
    else {
      // Keep a delayed photo from a previous visitor out of a newly opened card.
      const target = document.createElement('span');
      picture.append(target);
      window.showChatAvatar?.(target, msg);
    }

    if (!from && !msg.otherChannel && supported && window.replyToChat) {
      action(msg.platform === 'youtube' ? 'Mention' : 'Reply', () => window.replyToChat(msg));
    }
    const people = document.getElementById('open-people');
    if (supported && msg.userId && window.showPersonNotes && people && getComputedStyle(people).display !== 'none') {
      action('Notes & moderation', () => window.showPersonNotes(person));
    }
    if (window.ignoreChatter) action('Ignore locally', () => window.ignoreChatter(msg));
    let href;
    if (msg.platform === 'twitch' && /^[a-z0-9_]{1,25}$/i.test(msg.user)) href = 'https://www.twitch.tv/' + msg.user.toLowerCase();
    if (msg.platform === 'youtube' && /^UC[\w-]{22}$/.test(msg.userId)) href = 'https://www.youtube.com/channel/' + msg.userId;
    if (href) {
      const link = element('a', 'View profile ↗');
      link.href = href;
      link.target = '_blank';
      link.rel = 'noreferrer noopener';
      actions.append(link);
    }
    render();
    dialog.showModal();
    list.scrollTop = 0;
    if (from) return;
    try {
      const params = new URLSearchParams({ platform: msg.platform, id: msg.userId || '', name: msg.user });
      const res = await fetch('/api/chat/person?' + params, { signal: state.controller.signal });
      if (res.ok) {
        state.saved = await res.json();
        state.status = state.saved.length ? 'Recent chat and up to 200 saved messages from 30 days' : 'No saved messages in 30 days';
      } else state.status = res.status === 404 ? 'History is off' : 'Saved messages unavailable';
    } catch {
      state.status = 'Saved messages unavailable';
    }
    if (current === state) render();
  };
})();
