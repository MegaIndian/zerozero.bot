// Private desk only. Persist account IDs and local visit days, never notes,
// usernames, message contents or highlights. Never post anything to chat.
(() => {
  const params = new URLSearchParams(location.search);
  if (['overlay', 'popout', 'chat'].some(key => params.has(key))) return;
  const bar = document.querySelector('.ct-bar');
  if (!bar) return;
  const strip = document.createElement('aside');
  strip.id = 'viewer-context';
  strip.hidden = true;
  strip.setAttribute('aria-label', 'Private viewer context');
  bar.after(strip);
  const monthNames = ['january','february','march','april','may','june','july','august','september','october','november','december'];
  function birthday(text, now) {
    const match = text.match(/^\s*birthday\s*:\s*(\d{1,2}|[a-z]+)[- ]+(\d{1,2})(?:st|nd|rd|th)?\s*$/im);
    if (!match) return false;
    const month = match[1].toLowerCase();
    const number = Number(month) || monthNames.findIndex(m => month === m || month === m.slice(0, 3)) + 1;
    return number === now.getMonth() + 1 && Number(match[2]) === now.getDate();
  }
  let live = false, returning = false, priority = false, profile, timer, pending;
  let visits = new Map(), queue = [], generation = 0;
  const privateMode = () => document.body.classList.contains('ct-private');
  const storage = () => 'zzb-viewer-visits-' + profile;
  const key = person => person.platform + ':' + person.userId;
  const day = date => date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');

  function allowed(d) {
    return !d.from && !d.msg.otherChannel && !d.msg.hidden && !d.ignored && d.row.isConnected &&
      !d.row.classList.contains('removed') && !d.row.classList.contains('ct-ignore');
  }
  function draw() {
    strip.replaceChildren();
    queue = queue.filter(item => allowed(item.detail));
    strip.hidden = privateMode() || !queue.length;
    if (strip.hidden) return;
    for (const item of queue) {
      const line = document.createElement('div');
      const show = document.createElement('button');
      show.type = 'button';
      const label = document.createElement('strong');
      label.textContent = item.label + ' · ' + item.detail.msg.user;
      const text = document.createElement('span');
      text.textContent = item.text;
      show.append(label, text);
      show.onclick = () => { if (allowed(item.detail) && !privateMode()) window.openChatCard(item.detail); };
      const dismiss = document.createElement('button');
      dismiss.type = 'button';
      dismiss.textContent = '×';
      dismiss.setAttribute('aria-label', 'Dismiss ' + item.detail.msg.user);
      dismiss.onclick = () => remove(item);
      line.append(show, dismiss);
      strip.append(line);
    }
  }
  function remove(item) {
    queue = queue.filter(i => i !== item);
    draw();
  }
  function clear() {
    generation++;
    clearTimeout(timer);
    queue = [];
    draw();
  }
  function loadNotes() {
    if (!returning) return;
    pending = fetch('/api/people').then(async r => {
      if (!r.ok) return new Map();
      const data = await r.json();
      return new Map(data.people.map(person => [key(person), person.notes]));
    }).catch(() => new Map());
  }
  function configure(options) {
    clear();
    pending = null;
    returning = !!options.returning;
    priority = !!options.priority;
    profile = options.profile;
    visits = new Map();
    if (returning) {
      try { visits = new Map(JSON.parse(localStorage.getItem(storage()) || '[]')); } catch { /* memory only */ }
      loadNotes();
    }
  }
  function visit(d) {
    const now = new Date();
    const id = key(d.msg);
    const today = day(now);
    const previous = visits.get(id);
    if (previous === today) return;
    visits.delete(id);
    visits.set(id, today);
    if (visits.size > 2000) visits.delete(visits.keys().next().value);
    try { localStorage.setItem(storage(), JSON.stringify([...visits])); } catch { /* memory only */ }
    const source = pending, version = generation;
    source?.then(notes => {
      if (!returning || version !== generation || source !== pending || privateMode() || !allowed(d)) return;
      const entries = notes.get(id) || [];
      const todayBirthday = entries.some(n => birthday(n.text, now));
      if (!todayBirthday && !previous) return;
      const label = todayBirthday ? 'Birthday today' : 'Last seen ' + previous;
      const note = entries.find(n => !/^\s*birthday\s*:/im.test(n.text));
      const item = { detail: d, label, text: note ? 'Private note · ' + note.text.slice(0, 120) : 'Private reminder' };
      queue = queue.filter(i => !i.reminder);
      queue.unshift({ ...item, reminder: true });
      const reminder = queue[0];
      clearTimeout(timer);
      timer = setTimeout(() => remove(reminder), 12000);
      draw();
    });
  }
  window.addEventListener('chat-context', e => configure(e.detail));
  window.addEventListener('chat-concealed', clear);
  window.addEventListener('chat-replay', () => { live = false; clear(); });
  window.addEventListener('zzb-disconnected', () => { live = false; clear(); });
  window.addEventListener('zzb-event', ({ detail }) => {
    if (detail.type === 'chat-live') live = true;
    if (detail.type === 'people' || detail.type === 'profile') { clear(); loadNotes(); }
    if (detail.type === 'moderation' || detail.type === 'banned-words') clear();
  });
  window.addEventListener('chat-row', ({ detail: d }) => {
    if (d.restored || !live || (!returning && !priority) || privateMode() || !allowed(d)) return;
    if (returning && d.msg.userId) visit(d);
    if (!priority) return;
    const label = d.mention ? 'Mention' : d.msg.firstMessage ? 'First chat' : d.text?.includes('?') ? 'Question' :
      d.highlight || d.msg.kind === 'highlight' ? 'Highlight' : '';
    if (!label) return;
    queue.push({ detail: d, label, text: d.text.slice(0, 160) });
    if (queue.length > (queue[0].reminder ? 4 : 3)) queue.splice(queue[0].reminder ? 1 : 0, 1);
    draw();
  });
  if (window.chatContext) configure(window.chatContext);
})();
