// Lightweight, read-only OBS browser docks. Never join the pop-out channel or
// load moderator tools, credentials, private notes, or historical activity.
(() => {
  // Existing OBS setups use feed=chat for the combined feed.
  const mode = new URLSearchParams(location.search).get('feed');
  const eventsOnly = mode === 'events' || mode === 'arrivals';
  const feed = document.getElementById('feed');
  const status = document.getElementById('status');
  const follow = document.getElementById('follow');
  const title = mode === 'chat-only' ? 'Chat' : mode === 'arrivals' ? 'Follows and raids' :
    eventsOnly ? 'Events' : 'Chat and events';
  document.title = 'zerozero.bot · '+title;
  document.getElementById('title').textContent = title;
  document.body.classList.toggle('events',eventsOnly);
  const labels = { sub:'Subscribed', resub:'Resubscribed', gift:'Gift subscription',
    'gift-bomb':'Gift subscriptions', 'gift-upgrade':'Continued a gift', follow:'Followed',
    raid:'Raid', cheer:'Cheer', superchat:'Super Chat', ban:'Banned', timeout:'Timed out', unban:'Unbanned' };
  function appearance(style) {
    const body = document.body;
    body.style.setProperty('--size',style.size+'px');
    body.style.setProperty('--gap',style.gap+'px');
    body.style.setProperty('--font',style.font);
    body.classList.toggle('hide-badges',!style.badges);
    body.classList.toggle('compact',style.compact);
    schedule();
  }
  const rows = new Map();
  let frame = 0, position;
  const jump = () => {
    feed.scrollTop = feed.scrollHeight;
    position = feed.scrollTop;
    follow.hidden = true;
  };
  function schedule() {
    if (!follow.hidden || frame) return;
    frame = requestAnimationFrame(() => { frame = 0; if (follow.hidden) jump(); });
  }
  feed.onscroll = () => {
    if (position !== feed.scrollTop) follow.hidden = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 40;
    position = undefined;
  };
  follow.onclick = jump;
  function remove(key) {
    rows.get(key)?.remove();
    rows.delete(key);
  }
  function clear() {
    rows.clear();
    feed.replaceChildren();
    follow.hidden = true;
  }
  function line(ev) {
    const activity = ev.type === 'activity';
    if (activity ? mode === 'chat-only' : eventsOnly) return;
    const key = [ev.type,ev.platform,ev.id].join(':');
    if (ev.hidden || ev.otherChannel || ev.offStream || ev.banned || ev.fromBomb) return remove(key);
    if (mode === 'arrivals' && ev.kind !== 'follow' && ev.kind !== 'raid') return;
    if (rows.has(key)) return;
    const label = activity && Object.hasOwn(labels,ev.kind) ? labels[ev.kind] : null;
    if (activity && !label) return;
    const row = document.createElement('article');
    row.dataset.platform = ev.platform;
    if (activity) row.className = 'event';
    else {
      row.dataset.id = ev.id;
      if (ev.userId) row.dataset.userId = ev.userId;
    }
    function add(tag, text, cls = '') {
      const el = document.createElement(tag);
      el.className = cls;
      el.textContent = text;
      row.append(el);
    }
    add('small',ev.platform);
    if (!activity && ev.badges?.length) add('small',ev.badges.join(' · '),'badges');
    add('b',ev.anonymous ? 'Anonymous' : ev.user);
    if (activity) add('p',[label,ev.amount || ev.count].filter(Boolean).join(' · '));
    else add('p',ev.parts.map(p => p.type === 'text' ? p.text : p.alt).join(''));
    rows.set(key,row);
    feed.append(row);
    if (rows.size > 300) remove(rows.keys().next().value);
    schedule();
  }
  const stream = new EventSource('/dock-events');
  let live = false;
  stream.onopen = () => {
    clear();
    live = false;
    status.textContent = 'Connecting';
    appearance({size:15,gap:8,font:'inherit',badges:true,compact:false});
  };
  stream.onerror = () => { status.textContent = stream.readyState === EventSource.CLOSED ? 'Check Advanced chat tools and reload' : 'Reconnecting'; };
  stream.onmessage = ({data}) => {
    const ev = JSON.parse(data);
    if (ev.type === 'chat-live') { live = true; status.textContent = 'Live'; }
    if (ev.type === 'dock-style') appearance(ev);
    if (ev.type === 'profile' && live) { clear(); location.reload(); }
    if (ev.type === 'banned-words') clear();
    if (ev.type === 'activity' || ev.type === 'chat') line(ev);
    if (ev.type === 'moderation' && ev.action !== 'unban') {
      for (const [key,row] of rows) {
        const {platform,id,userId} = row.dataset;
        if (!id || ev.platform !== platform) continue;
        if (ev.action === 'clear' || id === ev.messageId ||
            (ev.action !== 'delete' && ev.userId && ev.userId === userId)) remove(key);
      }
    }
  };
})();
