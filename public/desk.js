// Keep the existing modules in charge of actions, state and profile-specific visibility.
(() => {
  const params = new URLSearchParams(location.search);
  if (['overlay', 'chat', 'popout'].some((p) => params.has(p))) return;
  const byId = (id) => document.getElementById(id);
  const nav = document.querySelector('#sidebar .nav');
  const desk = byId('desk');
  const dock = byId('dock');
  const sidebar = byId('sidebar');
  const chat = byId('chat');
  const pills = sidebar.querySelector('.pills');
  const foot = byId('desk-foot');
  const filter = byId('desk-filter');
  document.body.classList.add('stream-desk');
  const tools = document.createElement('div');
  tools.className = 'desk-tools';
  sidebar.append(tools);
  tools.append(nav, sidebar.querySelector('.section-label'), pills, sidebar.querySelector('.sidebar-foot'));
  document.querySelector('#bar h1').textContent = 'Live chat';
  const audience = document.createElement('span');
  audience.id = 'desk-viewers';
  audience.hidden = true;
  document.querySelector('#bar h1').after(audience);
  // Local display preference. Counts keep updating for history and OBS.
  const viewerToggle = document.createElement('button');
  viewerToggle.id = 'toggle-viewers';
  viewerToggle.type = 'button';
  viewerToggle.setAttribute('aria-controls', 'desk-viewers viewers-total status-twitch status-youtube');
  audience.after(viewerToggle);
  const viewerKey = 'zzb.desk.hideViewerCounts';
  function showCounts(hidden) {
    document.body.classList.toggle('hide-viewer-counts', hidden);
    viewerToggle.textContent = hidden ? 'Show viewers' : 'Hide viewers';
    viewerToggle.title = (hidden ? 'Show' : 'Hide') + ' viewer counts in this window';
  }
  let hiddenCounts = false;
  try { hiddenCounts = localStorage.getItem(viewerKey) === '1'; } catch {}
  showCounts(hiddenCounts);
  viewerToggle.onclick = () => {
    const hidden = !document.body.classList.contains('hide-viewer-counts');
    showCounts(hidden);
    try { localStorage.setItem(viewerKey, hidden ? '1' : '0'); } catch {}
  };
  const counts = new Map();
  window.addEventListener('zzb-event', ({ detail: ev }) => {
    if (ev.type !== 'viewers') return;
    if (ev.count == null) counts.delete(ev.platform);
    else counts.set(ev.platform, ev.count);
    const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
    audience.textContent = total.toLocaleString() + (total === 1 ? ' viewer' : ' viewers');
    audience.hidden = !counts.size;
  });
  window.addEventListener('zzb-disconnected', () => {
    counts.clear();
    audience.hidden = true;
  });
  foot.append(byId('opt-time').closest('label'));
  byId('main').append(byId('resume'));
  foot.hidden = filter.hidden = false;

  // Move the original status nodes back when the overview gives way to a panel.
  const wide = matchMedia('(min-width: 960px)');
  function layout() {
    const visible = wide.matches && dock.hidden;
    desk.hidden = !visible;
    sidebar.querySelector('.section-label').hidden = visible;
    if (visible) byId('desk-connections').append(pills);
    else sidebar.querySelector('.sidebar-foot').before(pills);
  }
  wide.addEventListener('change', layout);
  new MutationObserver(layout).observe(dock, { attributes: true, attributeFilter: ['hidden'] });
  layout();
  for (const button of desk.querySelectorAll('[data-open]')) {
    button.onclick = () => byId(button.dataset.open)?.click();
  }

  // Use the original windows and their existing bring-back handlers.
  const windows = byId('desk-popouts');
  byId('open-popouts').hidden = !byId('popout-chat');
  byId('open-popouts').onclick = () => windows.showModal();
  windows.querySelector('[data-close]').onclick = () => windows.close();
  function updateWindows() {
    for (const button of windows.querySelectorAll('[data-window]')) {
      const panel = button.dataset.window;
      const out = document.body.classList.contains(panel + '-popped');
      button.textContent = (out ? 'Bring back ' : 'Pop out ') + panel;
      button.onclick = () => {
        const target = out ? document.querySelector('.popped-note[data-panel="' + panel + '"] button')
          : byId('popout-' + panel);
        target?.click();
      };
    }
  }
  updateWindows();
  new MutationObserver(updateWindows).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  const moderation = byId('open-moderation');
  moderation.hidden = !byId('open-activity');
  moderation.title = 'Review bans and timeouts. Hover a chat message to moderate it.';

  const follow = byId('desk-follow');
  follow.onclick = () => byId('resume').click();
  function showPosition() {
    const paused = chat.scrollHeight - chat.scrollTop - chat.clientHeight > 1;
    if (paused !== follow.classList.contains('paused')) {
      follow.classList.toggle('paused', paused);
      follow.textContent = paused ? 'Jump to latest' : 'Following chat';
    }
  }
  chat.addEventListener('scroll', showPosition);
  new ResizeObserver(showPosition).observe(chat);
  for (const button of filter.querySelectorAll('[data-platform]')) {
    button.onclick = () => {
      for (const item of filter.querySelectorAll('[data-platform]')) item.setAttribute('aria-pressed', String(item === button));
      chat.dataset.platformFilter = button.dataset.platform;
      fitNames(); // app.js: measure names after the hidden rows become visible.
      follow.click();
    };
  }

  // SVG paths are local constants. Reorder the actual buttons, preserving their
  // event listeners, live badges, and keyboard order, including late additions.
  const order = [
    ['', 'M4 4h16v13H9l-5 4z M8 9h8m-8 4h5'],
    ['activity', 'M2 12h5l3-8 4 16 3-8h5'],
    ['people', 'M15 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M3 21a8 8 0 0 1 16 0 M18 5q6 4 0 8'],
    ['moderation', 'M12 2l8 4v6q0 6-8 10-8-4-8-10V6z M9 12l2 2 4-5'],
    ['banned', 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M6 6l12 12'],
    ['controls', 'M3 5h18v13H3z M9 21h6 M10 9l5 3-5 3z'],
    ['predictions', 'M4 20V9m8 11V4m8 16v-7'],
    ['auto-predictions', 'M12 2l3 7 7 3-7 3-3 7-3-7-7-3 7-3z'],
    ['viewer-list', 'M3 5h18v14H3z M7 9h1m4 0h5M7 15h1m4 0h5'],
    ['graph', 'M3 3v17h18M6 15l5-6 4 3 6-8'],
    ['history', 'M3 5v6h6 M3 11a9 9 0 1 1 2 7 M12 7v5l4 2'],
    ['commands', 'M5 6l6 6-6 6m8 0h7'],
    ['automations', 'M3 3h7v7H3z M14 14h7v7h-7z M10 6h7v8 M14 11l3 3 3-3'],
    ['decks', 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z'],
    ['counters', 'M9 3L5 21M19 3l-4 18M3 9h18M2 15h18'],
    ['plugins', 'M8 2v5m8-5v5M5 7h14v4a7 7 0 0 1-14 0z M12 18v4'],
    ['ask', 'M4 5h16v12H9l-5 4z M9 10q3-6 6-1 0 2-3 3 M12 14v.1'],
    ['studio-tools', 'M3 12h4l3-8 4 16 3-8h4'],
    ['chat-creator', 'M3 21l3-7L17 3l4 4L10 18z M14 6l4 4 M6 3v6M3 6h6 M18 15v6m-3-3h6'],
    ['voice', 'M9 6a3 3 0 1 1 6 0v6a3 3 0 1 1-6 0z M5 11a7 7 0 0 0 14 0 M12 18v4'],
    ['forbidden', 'M4 4h16v12H9l-5 4z M9 7l6 6 M15 7l-6 6'],
    ['tts', 'M3 9h4l6-5v16l-6-5H3z M16 8q4 4 0 8 M19 5q6 7 0 14'],
    ['obs', 'M3 5h18v13H3z M8 21h8 M12 18v3'],
    ['onstream', 'M5 17h14l-2-4V9a5 5 0 1 0-10 0v4z M10 20h4'],
    ['overlays', 'M2 4h14v12H2z M16 9h6v12H8v-5'],
    ['rehearsal', 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M10 8l6 4-6 4z'],
    ['obs-docks', 'M3 4h18v16H3z M3 9h18 M13 9v11'],
    ['popouts', 'M10 4H4v16h16v-6M13 3h8v8M21 3L10 14'],
    ['settings', 'M3 7h18M3 17h18M8 4v6m8 4v6'],
  ];
  const svgNS = 'http://www.w3.org/2000/svg';
  function navIcon(path) {
    const icon = document.createElementNS(svgNS, 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    const line = document.createElementNS(svgNS, 'path');
    line.setAttribute('d', path);
    icon.append(line);
    return icon;
  }

  // Start each group even when its first tool is disabled for this profile.
  const sections = new Map([
    ['people', 'Community'], ['controls', 'Stream'], ['commands', 'Bot tools'],
    ['ask', 'AI & voice'], ['obs', 'Production'],
  ]);
  const groups = [];
  let target = nav;
  for (const [key, path] of order) {
    if (sections.has(key)) {
      const group = document.createElement('div');
      group.className = 'desk-group';
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'desk-toggle';
      toggle.append(navIcon(path), sections.get(key));
      target = document.createElement('div');
      target.id = 'desk-group-' + key;
      toggle.setAttribute('aria-controls', target.id);
      toggle.setAttribute('aria-expanded', String(key === 'people'));
      toggle.onclick = () => toggle.setAttribute('aria-expanded', String(toggle.getAttribute('aria-expanded') !== 'true'));
      group.append(toggle, target);
      nav.append(group);
      groups.push(group);
    }
    if (key === 'settings') target = nav;
    const button = key ? byId('open-' + key) : nav.querySelector('.active');
    if (!button) continue;
    button.querySelector('.ico')?.remove();
    button.prepend(navIcon(path));
    target.append(button);
  }

  function updateGroups() {
    for (const group of groups) {
      const buttons = [...group.lastElementChild.children];
      const shown = buttons.filter(button => !button.hidden && getComputedStyle(button).display !== 'none');
      if (group.hidden !== !shown.length) group.hidden = !shown.length;
      group.classList.toggle('has-live', shown.some(button => button.querySelector('.live-tag:not([hidden])')));
    }
  }
  // Also reveal panels restored on launch or opened from the right-hand cards.
  new MutationObserver(changes => {
    for (const { target } of changes) {
      if (target.classList.contains('panel-open')) {
        target.closest('.desk-group')?.firstElementChild.setAttribute('aria-expanded', 'true');
      }
    }
    if (changes.some(c => c.attributeName === 'hidden' && !groups.includes(c.target) && c.target.closest('.desk-group'))) updateGroups();
  }).observe(nav, { subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
  // profile.js updates its feature stylesheet after dispatching this event.
  window.addEventListener('chat-tools', () => queueMicrotask(updateGroups));
  updateGroups();
})();
