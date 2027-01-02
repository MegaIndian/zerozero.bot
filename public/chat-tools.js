// Main desk only. Keep the original rows in place for moderation and chat tabs.
(() => {
  const params = new URLSearchParams(location.search);
  if (['overlay', 'popout', 'chat'].some(key => params.has(key))) return;
  const $ = id => document.getElementById(id);
  const chat = $('chat');
  const data = window.chatRowData = new WeakMap();
  function visibleRows() {
    const rows = [];
    for (let row = chat.firstElementChild; row; row = row.nextElementSibling) {
      const d = data.get(row);
      if (d) rows.push(d);
    }
    return rows;
  }
  const lines = value => value.split(/[,\n]/).map(w => w.trim().toLowerCase()).filter(Boolean);
  const textOf = msg => msg.parts.map(p => p.text ?? p.alt).join('');
  const userKey = msg => msg.platform + ':' + (msg.userId || msg.user.toLowerCase());
  const node = (tag, text, cls) => {
    const el = document.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  function button(label, action) {
    const b = node('button', label);
    b.type = 'button';
    b.onclick = action;
    return b;
  }
  const filters = ['All messages', 'Mentions', 'First chat', 'Questions', 'Highlights', 'Replies', 'Moderators', 'Subscribers', 'Paid', 'Links'];
  const tools = node('div', '', 'ct-bar');
  tools.hidden = true;
  tools.innerHTML = `
    <select id="ct-filter" aria-label="Filter messages"></select>
    <input type="search" id="ct-query" maxlength="320" placeholder="Search chat" aria-label="Search live chat" title="Use quotes, from:name, in:twitch, is:reply, AND, OR and NOT. See Layouts for examples.">
    <small id="ct-count" aria-live="polite"></small>
    <button id="ct-inbox" aria-label="Mentions inbox" title="Mentions inbox">@</button>
    <button id="ct-split" aria-pressed="false">Split</button>
    <button id="ct-layouts">Layouts</button>
    <button id="ct-pause" aria-pressed="false">Pause</button>
    <button id="ct-options" aria-label="Chat settings" title="Chat settings">⚙</button>`;
  chat.before(tools);
  const filter = $('ct-filter'), search = $('ct-query');
  filters.forEach(label => filter.add(new Option(label, label)));
  const prefs = node('dialog', '', 'ct-dialog');
  prefs.innerHTML = `<form id="ct-prefs">
    <div class="dlg-head"><h2>Chat settings</h2><button type="button" id="ct-close" aria-label="Close">×</button></div>
    <h3>Highlights</h3>
    <label>Names to highlight, including your own<input name="aliases" placeholder="Channel names are included automatically"></label>
    <label>Words or phrases<input name="phrases" placeholder="Separate with commas"></label>
    <label>People to highlight<input name="people" placeholder="Names separated by commas"></label>
    <div class="ct-pair"><label>Mention color<input type="color" name="mention"></label><label>Highlight color<input type="color" name="accent"></label></div>
    <h3>Notification rules</h3>
    <label>Alert when a message matches any line<textarea name="rules" maxlength="1600" rows="3" placeholder="is:mention&#10;is:question AND in:twitch&#10;from:friend OR &quot;great game&quot;"></textarea></label>
    <p>Use the same expressions as chat search. Leave blank for your highlights. See matches in the @ inbox under Alerts.</p>
    <label><input type="checkbox" name="sound"> Play a sound for new alerts</label>
    <label><input type="checkbox" name="desktopAlerts"> Desktop alerts while this window is in the background</label>
    <p>Notifications omit names and message text. Open one to review the inbox.</p>
    <h3>Private reminders</h3>
    <label><input type="checkbox" name="priority"> Keep the latest mentions, questions, first chats and highlights above chat</label>
    <label><input type="checkbox" name="returning"> Remember visit dates on this device and show returning viewers’ notes and birthdays</label>
    <p>To get a birthday reminder, add a People note like Birthday: 04-25 or Birthday: April 25.</p>
    <h3>Appearance</h3>
    <div class="ct-pair"><label>Text size (px)<input type="number" required min="11" max="32" name="size"></label>
    <label>Spacing (px)<input type="number" required min="2" max="24" name="gap"></label></div>
    <label>Font<select name="font"><option value="inherit">Default</option><option>Arial</option><option>Verdana</option><option>Georgia</option><option>monospace</option></select></label>
    <label><input type="checkbox" name="avatars"> Show profile pictures</label>
    <label><input type="checkbox" name="badges"> Show badges</label>
    <label><input type="checkbox" name="compact"> Compact chat (hide avatars and reduce spacing)</label>
    <h3>Privacy and scrolling</h3>
    <label>Ignore people locally<input name="ignore" placeholder="Name, twitch:name, or ID added from a card"></label>
    <label>Hide messages containing<input name="hide" placeholder="Words or phrases separated by commas"></label>
    <label><input type="checkbox" name="hover"> Pause scrolling while hovering over chat</label>
    <label><input type="checkbox" name="streamer"> Streamer mode · conceal desk chat and cards</label>
    <label><input type="checkbox" name="auto"> Conceal while connected OBS streams or records</label>
    <h3>Keyboard shortcuts</h3>
    <p>Ctrl + F searches. End follows live chat. Escape clears search. Choose a letter for each Alt shortcut.</p>
    <div class="ct-pair">${['Pause', 'Split', 'Privacy', 'Compose', 'Inbox', 'Layouts', 'Column', 'Search', 'Latest'].map(k => '<label>'+k+' · Alt +<input required maxlength="1" pattern="[a-zA-Z]" name="key'+k+'"></label>').join('')}</div>
    <p role="alert"></p><div class="ct-actions"><button type="reset">Defaults</button><button class="primary">Save settings</button></div>
  </form>`;
  const modal = node('dialog', '', 'ct-dialog');
  document.body.append(prefs, modal);
  const form = $('ct-prefs');
  const defaults = { aliases:'', phrases:'', people:'', ignore:'', hide:'', accent:'#e8a83a', mention:'#8582ff',
    size:15, gap:8, font:'inherit', avatars:true, badges:true, compact:false, hover:false, sound:false, desktopAlerts:false,
    streamer:false, auto:false, returning:false, priority:false, rules:'', keyPause:'p', keySplit:'s', keyPrivacy:'h', keyCompose:'c',
    keyInbox:'i', keyLayouts:'l', keyColumn:'n', keySearch:'f', keyLatest:'e' };
  let options = { ...defaults }, profile, enabled = false, live = false, broadcasting = false;
  let channels = {}, paused = false, hover = false, concealed = false, friends = [];
  let aliases, blocked, hidden = [], people, phrases;
  const storageKey = () => 'zzb-chat-tools-' + profile;
  function populate(values) {
    for (const key of Object.keys(defaults)) {
      const input = form.elements[key];
      if (input.type === 'checkbox') input.checked = values[key];
      else input.value = values[key];
    }
  }
  $('ct-options').onclick = () => {
    populate(options);
    form.querySelector('[role=alert]').textContent = '';
    prefs.showModal();
    prefs.scrollTop = 0;
  };
  $('ct-close').onclick = () => prefs.close();
  form.onreset = e => { e.preventDefault(); populate(defaults); };
  form.onsubmit = async e => {
    e.preventDefault();
    const next = {};
    for (const key of Object.keys(defaults)) {
      const input = form.elements[key];
      next[key] = input.type === 'checkbox' ? input.checked : input.value;
    }
    const keys = Object.keys(next).filter(k => k.startsWith('key')).map(k => next[k].toLowerCase());
    if (new Set(keys).size < keys.length) {
      form.querySelector('[role=alert]').textContent = 'Give each shortcut a different letter.';
      return;
    }
    try { notificationRules(next.rules); }
    catch (err) { form.querySelector('[role=alert]').textContent = err.message; return; }
    if (next.desktopAlerts && window.Notification?.permission !== 'granted') {
      const owner = profile;
      let granted = false;
      try { granted = await window.Notification.requestPermission() === 'granted'; } catch {}
      if (!enabled || owner !== profile || !prefs.open) return;
      if (!granted) {
        form.elements.desktopAlerts.checked = false;
        form.querySelector('[role=alert]').textContent = 'Desktop notifications unavailable. Allow them in system or browser settings or save without them.';
        return;
      }
    }
    options = next;
    if (options.sound) audioContext()?.resume();
    prefs.close();
    save();
  };
  function save() {
    try { localStorage.setItem(storageKey(), JSON.stringify(options)); } catch {}
    configure();
  }
  let audio, lastSound = 0;
  let toast, lastAlert = 0;
  function closeNotification() {
    toast?.close();
    toast = undefined;
  }
  function notifyDesktop() {
    if (!options.desktopAlerts || window.Notification?.permission !== 'granted' || document.hasFocus?.()
        || Date.now()-lastAlert < 10000) return;
    lastAlert = Date.now();
    closeNotification();
    try {
      const current = new window.Notification('zerozero.bot', {body:'New chat alert',tag:'chat-alert',silent:true});
      toast = current;
      current.onclick = () => {
        if (current !== toast || !enabled || concealed) return;
        closeNotification();
        window.focus();
        if (!document.querySelector('dialog[open]')) openInbox(true);
      };
    } catch { /* The inbox is still available if the OS blocks delivery. */ }
  }
  function audioContext() {
    if (!window.AudioContext) return;
    return audio ??= new AudioContext();
  }
  function chime() {
    if (!live || !options.sound || concealed || Date.now() - lastSound < 1500) return;
    const ctx = audioContext();
    if (!ctx || ctx.state !== 'running') return;
    lastSound = Date.now();
    const tone = ctx.createOscillator(), gain = ctx.createGain();
    tone.frequency.value = 740;
    gain.gain.value = 0.06;
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
    tone.connect(gain).connect(ctx.destination);
    tone.start();
    tone.stop(ctx.currentTime + 0.16);
  }
  document.addEventListener('pointerdown', () => { if (enabled && options.sound) audioContext()?.resume(); });
  function privacy() {
    concealed = enabled && (options.streamer || (options.auto && broadcasting));
    document.body.classList.toggle('ct-private', concealed);
    if (concealed || !enabled || !options.desktopAlerts) closeNotification();
    if (concealed) {
      modal.close();
      closeInbox();
      if (search.value) { search.value = ''; refresh(); }
      window.dispatchEvent(new Event('chat-concealed'));
    }
    $('ct-options').textContent = concealed ? 'Privacy on' : '⚙';
    updateBadge();
    if (!concealed) schedule();
  }
  function channelAliases(channels) {
    const names = [channels.twitchChannel, channels.kickChannel].map(raw =>
      raw?.trim().match(/^(?:https?:\/\/)?(?:(?:www\.)?(?:twitch\.tv|kick\.com)\/)?@?([\w-]+)(?:[/?#].*)?$/i)?.[1]);
    const youtube = channels.youtubeChannel?.trim() || '';
    // YouTube also accepts watch links, live URLs and IDs. Those aren't names.
    const handle = youtube.match(/(?:^|\/)@([\p{L}\p{N}_.-]+)/u)?.[1];
    if (handle) names.push(handle);
    else if (/^[\p{L}\p{N}_.-]+$/u.test(youtube) && !/^UC[\w-]{22}$/.test(youtube)) names.push(youtube);
    return names.filter(Boolean);
  }
  function configure() {
    window.chatContext = { returning: enabled && options.returning, priority: enabled && options.priority, profile };
    window.dispatchEvent(new CustomEvent('chat-context', { detail: window.chatContext }));
    const names = channelAliases(channels);
    sourceNames = new Map(platforms.map(p => {
      const key = p.toLowerCase()+'Channel';
      return [p.toLowerCase(), channelAliases({[key]:channels[key]})[0]?.toLowerCase()];
    }));
    aliases = lines([...names, options.aliases].join(',')).map(n => n.replace(/^@/, '')).filter(Boolean);
    blocked = new Set(lines(options.ignore));
    hidden = lines(options.hide);
    people = new Set(lines(options.people));
    phrases = lines(options.phrases);
    try { rules = notificationRules(options.rules); } catch { rules = []; }
    for (const [key, value] of Object.entries({ size: options.size+'px', gap:options.gap+'px', font:options.font, accent:options.accent, mention:options.mention })) {
      document.body.style.setProperty('--ct-'+key, value);
    }
    document.body.classList.toggle('ct-on', enabled);
    document.body.classList.toggle('ct-no-avatar', enabled && (!options.avatars || options.compact));
    document.body.classList.toggle('ct-no-badges', enabled && !options.badges);
    document.body.classList.toggle('ct-compact', enabled && options.compact);
    privacy();
    syncPause();
    refresh(true);
  }
  function syncPause() {
    window.chatScrollPaused = enabled && (paused || (hover && options.hover));
    $('ct-pause').textContent = paused ? 'Resume' : 'Pause';
    $('ct-pause').setAttribute('aria-pressed', String(paused));
  }
  chat.addEventListener('mouseenter', () => { hover = true; syncPause(); });
  chat.addEventListener('mouseleave', () => {
    const following = window.chatScrollPaused && !paused;
    hover = false; syncPause();
    if (following && stickToBottom) $('resume').click();
  });
  $('ct-pause').onclick = () => { paused = !paused; syncPause(); if (!paused) $('resume').click(); };
  window.addEventListener('chat-resume', () => { paused = false; syncPause(); });
  function annotate(d) {
    const { msg, row } = d;
    const text = d.text ??= textOf(msg);
    const lower = d.lower ??= text.toLowerCase(), name = d.name ??= msg.user.toLowerCase();
    d.ignored = (blocked.size > 0 && (blocked.has(name) || blocked.has(msg.platform+':'+name) || blocked.has(userKey(msg).toLowerCase()))) || hidden.some(v => lower.includes(v));
    d.mention = aliases.some(n => {
      let pos = lower.indexOf(n);
      while (pos >= 0) {
        if (!/[\p{L}\p{N}_-]/u.test(lower[pos-1] || '') && !/[\p{L}\p{N}_-]/u.test(lower[pos+n.length] || '')) return true;
        pos = lower.indexOf(n, pos + 1);
      }
      return false;
    });
    d.highlight = d.mention || people.has(name) || phrases.some(s => lower.includes(s));
    d.links ??= text.match(/https?:\/\/[^\s<>"']+/gi)?.map(s => s.replace(/[.,!?)]+$/, '')) || [];
    d.tags = [true, d.mention, msg.firstMessage, text.includes('?'), d.highlight || msg.kind === 'highlight', msg.reply,
      msg.badges.includes('Mod'), msg.badges.some(x => ['Member','Founder','Sub'].includes(x)), msg.amount, d.links.length];
    themeRow(d);
    d.alert = !d.from && (rules.length ? rules.some(match => match(d)) : d.highlight);
    row.classList.toggle('ct-mention', enabled && d.mention);
    row.classList.toggle('ct-highlight', enabled && d.highlight && !d.mention);
    row.classList.toggle('ct-ignore', enabled && d.ignored);
  }
  // Bounded regular expressions. Each bit is a possible position in a branch,
  // so even a*a*a* never revisits input or forks a backtracking search.
  function patternSearch(pattern) {
    if (pattern.length > 96) throw Error('Use 96 characters or fewer per pattern.');
    const parts = Array.from(pattern);
    const fail = () => { throw Error('Invalid pattern. Use literals, ^ $ . [] + * ? and quoted alternatives.'); };
    const predefined = { d:/\d/, s:/\s/, w:/\w/, D:/\D/, S:/\S/, W:/\W/ };
    let pos = 0;
    function letter() {
      let literal = parts[pos++];
      if (literal === '\\') {
        literal = parts[pos++];
        if (!literal) fail();
        if (Object.hasOwn(predefined,literal)) return { test:c => predefined[literal].test(c) };
        if (/[a-z0-9]/i.test(literal)) fail();
      }
      literal = literal.toLowerCase();
      return { literal, test:c => c === literal };
    }
    function atom() {
      const c = parts[pos];
      if (c === '.') { pos++; return ch => ch !== '\n' && ch !== '\r'; }
      if ('^$*+?{}()]'.includes(c)) fail();
      if (c !== '[') return letter().test;
      pos++;
      const invert = parts[pos] === '^';
      if (invert) pos++;
      const tests = [];
      while (pos < parts.length && parts[pos] !== ']') {
        const start = letter();
        if (parts[pos] !== '-' || parts[pos+1] === ']') { tests.push(start.test); continue; }
        pos++;
        if (pos === parts.length) fail();
        const end = letter();
        if (!start.literal || !end.literal || start.literal > end.literal) fail();
        tests.push(ch => ch >= start.literal && ch <= end.literal);
      }
      if (!tests.length || parts[pos++] !== ']') fail();
      return ch => tests.some(test => test(ch)) !== invert;
    }
    function branch() {
      const anchored = parts[pos] === '^';
      if (anchored) pos++;
      const tests = [];
      let optional = 0, repeat = 0;
      while (pos < parts.length && parts[pos] !== '$' && parts[pos] !== '|') {
        if (tests.length >= 30) throw Error('Use up to 30 pattern atoms per alternative.');
        const bit = 1 << tests.length;
        tests.push(atom());
        const q = parts[pos];
        if (q === '?' || q === '*') optional |= bit;
        if (q === '+' || q === '*') repeat |= bit;
        if (q === '+' || q === '*' || q === '?') pos++;
      }
      if (!tests.length) fail();
      const end = parts[pos] === '$';
      if (end) pos++;
      if (pos < parts.length && parts[pos] !== '|') fail();
      const done = 1 << tests.length;
      const masks = new Map();
      function mask(ch) {
        if (masks.has(ch)) return masks.get(ch);
        let value = 0;
        for (let i = 0; i < tests.length; i++) if (tests[i](ch)) value |= 1 << i;
        if (masks.size < 256) masks.set(ch,value);
        return value;
      }
      // Expand optional paths in at most 30 forward steps.
      function closure(bits) {
        let more;
        while ((more = ((bits & optional) << 1) & ~bits)) bits |= more;
        return bits;
      }
      const initial = closure(1);
      return text => {
        let states = initial;
        for (const ch of text) {
          if (!end && (states & done)) return true;
          const consumed = states & mask(ch);
          if (anchored && !consumed) return false;
          states = closure((consumed << 1) | (consumed & repeat) | (anchored ? 0 : initial));
        }
        return !!(states & done);
      };
    }
    const branches = [branch()];
    while (pos < parts.length) {
      if (branches.length === 4) throw Error('Use up to four alternatives.');
      pos++;
      branches.push(branch());
    }
    const cache = new WeakMap();
    return d => {
      if (!cache.has(d)) cache.set(d,branches.some(test => test(d.lower)));
      return cache.get(d);
    };
  }
  // Compile expressions once per change. Never pass user patterns to RegExp.
  const flags = ['all','mention','first','question','highlight','reply','mod','sub','paid','link'];
  const queryHint = 'Combine words, "exact phrases", (from:alex,jo OR in:youtube) AND NOT has:link. Try !from:alex, badge:vip, has:emote, subtier:2 or is:mention,first,question,highlight,reply,mod,sub,paid,link,deleted,redemption,cheer-msg. Case-insensitive regex:"^hello\\s+\\w+$" supports . [] * + ? and quoted alternatives, without groups or backreferences.';
  function compile(query) {
    if (query.length > 320) throw Error('Use 320 characters or fewer.');
    const tokens = (query.match(/(?:[^\s()|"&]+|"[^"]*")+|&&?|\|\|?|[()"]/g) || [])
      .map(t => /^[-!]?regex:/i.test(t) ? t.replace(/regex:/i,'regex:') : t.toLowerCase());
    if (tokens.includes('"')) throw Error('Close the quotation marks.');
    if (!tokens.length) return null;
    let cursor = 0, patterns = 0;
    const at = (...words) => words.includes(tokens[cursor]);
    function term() {
      if (at('not','!','-')) { cursor++; const child = term(); return d => !child(d); }
      if (at('(')) {
        cursor++;
        const child = group();
        if (!at(')')) throw Error('Close the parentheses.');
        cursor++;
        return child;
      }
      if (cursor === tokens.length || at(')','or','|','||','and','&','&&')) throw Error('Enter a search term.');
      let token = tokens[cursor++];
      const negative = /^-.|^!(?:from|in|is|has|badge|regex|subtier):/.test(token);
      if (negative) token = token.slice(1);
      const field = token.match(/^(from|in|is|has|badge|regex|subtier):/)?.[1];
      const raw = token.slice(field ? field.length + 1 : 0).replaceAll('"','');
      const values = raw.split(',').map(v => v.trim()).filter(Boolean);
      if (!raw || (field && !values.length)) throw Error('Enter a value after the filter.');
      let check;
      if (field === 'regex') {
        if (++patterns > 2) throw Error('Use up to two patterns per expression.');
        check = patternSearch(raw);
      } else if (field === 'from' || field === 'in') {
        const names = new Set(values.map(v => v.replace(/^[@#]/,'')));
        check = field === 'from' ? d => names.has(d.name.replace(/^@/,'')) : d => names.has(d.msg.platform) || names.has(d.channel);
      } else if (field === 'badge') check = d => d.msg.badges.some(b => values.includes(b.toLowerCase())) ||
        d.msg.badgeIcons?.some(b => values.includes(b.id.toLowerCase()));
      else if (field === 'subtier') {
        if (!values.every(v => /^[123]$/.test(v))) throw Error('Use subscriber tiers 1, 2 or 3.');
        check = d => values.includes(String(d.msg.subTier));
      }
      else if (field === 'has' || field === 'is') {
        const checks = values.map(value => {
          if (value === 'deleted' || value === 'disabled') return d => d.row.classList.contains('removed');
          if (value === 'ban' || value === 'timeout') return d => d.row.dataset.removal === value;
          if (value === 'highlighted') return d => d.tags[4];
          if (value === 'first-msg') return d => d.msg.firstMessage;
          if (value === 'cheer-msg') return d => d.msg.event?.type === 'bits';
          if (value === 'redemption') return d => !!d.msg.rewardId;
          if (value === 'system') return d => !!d.msg.event;
          if (value === 'subscription') return d => ['sub','resub','gift','member'].includes(d.msg.event?.type);
          if (value === 'emote') return d => d.msg.parts.some(p => p.type === 'emote') || !!d.row.querySelector('img.chat-emote') ||
            (!d.from && d.msg.platform === 'twitch' && d.text.split(/\s+/).some(word => window.chatEmotes?.has(word)));
          if (value === 'badge') return d => d.msg.badges.length > 0;
          const idx = flags.indexOf(value);
          if (idx < 0) throw Error('Unknown filter “'+value+'”. See Layouts for examples.');
          return d => d.tags[idx];
        });
        check = d => checks.some(test => test(d));
      } else check = d => d.lower.includes(raw) || d.name.includes(raw);
      return negative ? d => !check(d) : check;
    }
    function all() {
      const checks = [term()];
      while (cursor < tokens.length && !at(')','or','|','||')) {
        if (at('and','&&','&')) cursor++;
        checks.push(term());
      }
      return checks.length === 1 ? checks[0] : d => checks.every(check => check(d));
    }
    function group() {
      const checks = [all()];
      while (at('or','|','||')) { cursor++; checks.push(all()); }
      return checks.length === 1 ? checks[0] : d => checks.some(check => check(d));
    }
    const test = group();
    if (cursor < tokens.length) throw Error('Unexpected closing parenthesis.');
    return test;
  }
  function notificationRules(value) {
    const lines = value.split('\n').filter(line => line.trim());
    if (lines.length > 12) throw Error('Use up to 12 notification rules.');
    return lines.map(compile);
  }
  let tag = 0, mainQuery, rules = [];
  function applyFilter(d) {
    const filtered = enabled && (!d.tags[tag] || (mainQuery && !mainQuery(d)));
    if (!!filtered !== !!d.filtered) d.row.classList.toggle('ct-filtered', !!filtered);
    d.filtered = !!filtered;
  }
  function refresh(full = false) {
    tag = filter.selectedIndex;
    try {
      mainQuery = compile(search.value);
      search.setAttribute('aria-invalid', 'false');
      search.title = queryHint;
      $('ct-count').textContent = '';
    } catch (err) {
      search.setAttribute('aria-invalid', 'true');
      search.title = err.message;
      $('ct-count').textContent = 'Check search';
      $('ct-count').title = err.message;
    }
    for (const d of visibleRows()) {
      if (full) annotate(d);
      if (d.parentButton) updateParent(d);
      applyFilter(d);
    }
    schedule();
  }
  search.oninput = filter.onchange = () => refresh();
  let modalPage;
  function openModal(title) {
    modalPage = title;
    closeInbox();
    const head = node('div', '', 'dlg-head');
    head.append(node('h2', title), button('Close', () => modal.close()));
    modal.replaceChildren(head);
    if (!modal.open) modal.showModal();
    modal.scrollTop = 0;
  }
  modal.onclose = () => { if (!modal.open) { modalPage = null; closeInbox(); modal.replaceChildren(); } };
  function preview(d) {
    if (concealed) return;
    openModal('Link preview');
    for (const value of d.links.slice(0, 6)) {
      let url;
      try { url = new URL(value); } catch { continue; }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue;
      modal.append(node('h3', url.host), node('p', url.pathname + url.search));
      // Only fetch thumbnails from known hosts after an explicit preview request.
      const video = url.hostname === 'youtu.be' ? url.pathname.slice(1)
        : ['www.youtube.com', 'youtube.com', 'm.youtube.com'].includes(url.hostname)
          ? url.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{11})\/?$/)?.[1] || url.searchParams.get('v') : '';
      let src;
      const emote = url.pathname.match(/^\/emotes\/([a-zA-Z0-9_-]{4,64})\/?$/)?.[1];
      if (/^[\w-]{11}$/.test(video || '')) src = 'https://i.ytimg.com/vi/'+video+'/hqdefault.jpg';
      else if (emote && ['7tv.app','www.7tv.app'].includes(url.hostname)) src = 'https://cdn.7tv.app/emote/'+emote+'/2x.webp';
      else if (emote && ['betterttv.com','www.betterttv.com'].includes(url.hostname)) src = 'https://cdn.betterttv.net/emote/'+emote+'/2x';
      else if (url.protocol === 'https:' && ['i.imgur.com','i.redd.it','pbs.twimg.com','images.unsplash.com','static-cdn.jtvnw.net'].includes(url.hostname)) src = url.href;
      if (src) {
        const image = node('img', '', 'ct-preview');
        image.alt = 'Image preview';
        image.referrerPolicy = 'no-referrer';
        image.onerror = () => image.remove();
        image.src = src;
        modal.append(image);
      }
      const a = node('a', 'Open '+url.hostname+' ↗');
      a.href = url.href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      modal.append(a);
    }
  }
  const canReply = d => !d.from && !d.msg.otherChannel && ['twitch','youtube'].includes(d.msg.platform);
  function thread(d) {
    if (concealed) return;
    openModal('Conversation');
    const root = d.msg.reply?.root || d.msg.id;
    const all = visibleRows().filter(x => x.msg.platform === d.msg.platform && x.from?.id === d.from?.id
      && !x.ignored && !x.row.classList.contains('removed'));
    const ids = new Set([root]);
    for (const x of all) if (x.msg.reply && (ids.has(x.msg.reply.parent) || x.msg.reply.root === root)) ids.add(x.msg.id);
    if (!all.some(x => x.msg.id === root)) modal.append(node('p','Original message unavailable.'));
    for (const x of all.filter(item => ids.has(item.msg.id))) {
      const line = node('section', '', 'ct-line');
      line.append(node('strong', x.msg.user), node('small', '  '+new Date(x.msg.time).toLocaleTimeString()), node('p', x.text));
      if (canReply(x)) line.append(button('Reply', () => { modal.close(); replyFromColumn(x); }));
      modal.append(line);
    }
  }
  function updateParent(d) {
    const original = d.parentRow?.deref();
    const parent = original?.isConnected && data.get(original);
    const label = '↪ '+(parent && available(parent) ? parent.msg.user : 'Thread');
    if (d.parentButton.textContent !== label) d.parentButton.textContent = label;
  }
  function attach(d) {
    if (d.attached) return;
    d.attached = true;
    const { row, msg } = d;
    const user = row.querySelector('.user');
    user.setAttribute('role','button');
    user.tabIndex = 0;
    user.onclick = () => { if (enabled && !concealed) window.openChatCard(d); };
    user.onkeydown = e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); user.click(); }
    };
    const head = row.querySelector('.head');
    if (msg.firstMessage) head.append(node('small','First chat','ct-first'));
    if (msg.reply) {
      let parent;
      for (let prev = row.previousElementSibling; prev; prev = prev.previousElementSibling) {
        const x = data.get(prev);
        if (x && x.msg.id === msg.reply.parent && x.msg.platform === msg.platform && x.from?.id === d.from?.id) {
          parent = x;
          break;
        }
      }
      const reply = button('', () => thread(d));
      d.parentButton = reply;
      d.parentRow = parent && new WeakRef(parent.row);
      updateParent(d);
      reply.className = 'ct-parent';
      head.append(reply);
    }
    if (d.links.length) {
      const link = button('Preview link', () => preview(d));
      link.className = 'ct-link';
      row.append(link);
    }
    if (canReply(d)) {
      const reply = button('Reply', () => window.replyToChat(msg));
      reply.className = 'ct-reply';
      row.append(reply);
    }
  }
  window.chatTextIgnored = text => {
    const lower = text.toLowerCase();
    return hidden.some(v => lower.includes(v));
  };
  window.ignoreChatter = msg => {
    options.ignore = [options.ignore, userKey(msg)].filter(Boolean).join(', ');
    save();
  };

  // Extra columns read the original chat records. Never copy moderation controls,
  // post messages or open an extra connection just to show a different filter.
  const panes = node('div', '', 'ct-panes');
  const columns = [];
  const unread = new Set();
  const platforms = ['Twitch','YouTube','Kick','TikTok'];
  const available = d => !d.ignored && !d.msg.hidden && !d.row.classList.contains('removed');
  const origin = d => d.from ? 'chat:'+d.from.id : d.msg.platform;
  let frame = 0, inbox, saved = [], activeName = '', themes = new Map(), restoringTab, sourceNames;
  function themeRow(d) {
    const theme = enabled && themes.get(origin(d));
    d.channel = d.from ? friends.find(f => f.id === d.from.id)?.label.toLowerCase()
      : sourceNames.get(d.msg.platform);
    if (!theme && !d.themed) return;
    d.themed = !!theme;
    d.row.style.setProperty('--ct-size', theme ? theme.size+'px' : '');
    d.row.style.setProperty('--ct-accent', theme?.accent || '');
  }
  function populateSources(select, selected, channelOnly = false) {
    select.replaceChildren();
    if (!channelOnly) select.add(new Option('My chat', 'mine'));
    for (const label of platforms) select.add(new Option(label, label.toLowerCase()));
    for (const f of friends) select.add(new Option(f.label, 'chat:'+f.id));
    if (!Array.from(select.options).some(o => o.value === selected)) select.add(new Option('Channel unavailable', selected));
    select.value = selected;
  }
  function sources() {
    for (const col of columns) populateSources(col.source, col.source.value);
    if (restoringTab && friends.length) chooseTab(restoringTab);
    refresh(true);
  }
  function schedule() {
    if (!frame && enabled && !concealed && (columns.length || mainQuery || tag || inbox || unread.size)) {
      frame = requestAnimationFrame(update);
    }
  }
  function replyFromColumn(d) {
    if (!available(d) || concealed || !canReply(d)) return;
    if (!$('chats').hidden) chooseTab('mine');
    window.replyToChat(d.msg);
  }
  function lineFor(d) {
    const item = node('div', '', 'ct-line');
    const author = button(d.msg.user, () => {
      if (available(d) && enabled && !concealed) window.openChatCard(d);
    });
    const source = d.from ? d.msg.platform+' · '+(d.channel || d.from.label || 'Guest chat') : d.msg.platform;
    item.append(author, node('small', source), node('p', d.text));
    if (d.msg.reply) item.append(button('Thread', () => thread(d)));
    if (canReply(d)) item.append(button('Reply', () => {
      if (!available(d) || concealed) return;
      if (inbox) modal.close();
      replyFromColumn(d);
    }));
    return item;
  }
  function draw(col, rows) {
    const { feed, mirrors } = col;
    const follow = !col.paused && (col.jump || feed.scrollHeight - feed.scrollTop - feed.clientHeight <= 1);
    col.jump = false;
    const keep = new Set();
    let previous;
    // A column is a bounded view. The original log stays intact for moderation.
    for (const d of rows.slice(-250)) {
      keep.add(d.row);
      let item = mirrors.get(d.row);
      if (!item) {
        item = lineFor(d);
        mirrors.set(d.row, item);
        feed.insertBefore(item, previous ? previous.nextElementSibling : feed.firstElementChild);
      }
      previous = item;
      item.classList.toggle('ct-highlight', !!d.highlight);
      item.classList.toggle('ct-unread', unread.has(d.row));
      const theme = themes.get(origin(d));
      if (item.ctTheme !== theme) {
        item.ctTheme = theme;
        item.style.setProperty('--ct-size', theme ? theme.size+'px' : '');
        item.style.setProperty('--ct-accent', theme?.accent || '');
      }
    }
    for (const [row, item] of mirrors) if (!keep.has(row)) { item.remove(); mirrors.delete(row); }
    if (follow) feed.scrollTop = feed.scrollHeight;
  }
  function update() {
    frame = 0;
    if (!enabled || concealed) return;
    const rows = columns.length || inbox || mainQuery || tag ? visibleRows() : [];
    if ((mainQuery || tag) && search.getAttribute('aria-invalid') !== 'true') {
      let count = 0;
      for (const d of rows) if (!d.filtered && !d.ignored && d.row.getClientRects().length) count++;
      $('ct-count').textContent = count + ' found';
    }
    for (const row of unread) {
      const d = data.get(row);
      if (!row.isConnected || !d || !available(d) || !(d.mention || d.alert)) unread.delete(row);
    }
    updateBadge();
    for (const col of columns) {
      const selected = col.source.value, index = col.filter.selectedIndex;
      draw(col, rows.filter(d => (selected === 'mine' ? !d.from : selected === origin(d)) &&
        available(d) && d.tags[index] && (!col.match || col.match(d))));
    }
    if (inbox) draw(inbox, rows.filter(d => available(d) && (inbox.alerts ? d.alert : d.mention)));
  }
  function updateBadge() {
    const count = concealed ? 0 : unread.size;
    const b = $('ct-inbox');
    b.textContent = count ? '@ '+count : '@';
    b.classList.toggle('ct-new', count > 0);
    b.setAttribute('aria-label', 'Mentions inbox'+(count ? ', '+count+' unread' : ''));
  }
  function closeInbox() {
    inbox = null;
  }
  $('ct-inbox').onclick = () => openInbox(false);
  function openInbox(alerts) {
    if (concealed) return;
    openModal('Mentions inbox');
    const feed = node('div','','ct-feed ct-inbox');
    const picker = node('select','');
    picker.setAttribute('aria-label','Inbox view');
    picker.add(new Option('Mentions','mentions'));
    picker.add(new Option('Alerts','alerts'));
    picker.value = alerts ? 'alerts' : 'mentions';
    inbox = { feed, mirrors:new Map(), alerts, jump:true };
    picker.onchange = () => { inbox.alerts = picker.value === 'alerts'; inbox.jump = true; schedule(); };
    const read = button('Mark all read', () => { unread.clear(); closeNotification(); updateBadge(); schedule(); });
    const bar = node('div','','ct-actions');
    bar.append(picker, read);
    modal.append(bar, node('p','Latest 250 matches across loaded chats. Alert rules apply to your own channels.'), feed);
    schedule();
  }
  function selectPlatform(name) {
    const match = Array.from($('desk-filter').querySelectorAll('[data-platform]')).find(b => b.dataset.platform === name);
    (match || $('desk-filter').querySelector('[data-platform=all]'))?.click();
  }
  function removeColumn(col) {
    col.side.remove();
    columns.splice(columns.indexOf(col), 1);
    labelColumns();
    if (!columns.length) {
      panes.before(chat);
      panes.remove();
      $('ct-split').setAttribute('aria-pressed', 'false');
      selectPlatform('all');
    }
  }
  function labelColumns() {
    $('ct-split').disabled = columns.length >= 3;
    columns.forEach(({source,filter,query},index) => {
      const label = ['Second','Third','Fourth'][index]+' chat';
      source.setAttribute('aria-label',label);
      filter.setAttribute('aria-label',label+' filter');
      query.setAttribute('aria-label',label+' search');
    });
  }
  function addColumn(config = {}) {
    if (columns.length >= 3) return;
    if (!columns.length) {
      chat.before(panes);
      panes.append(chat);
      $('ct-split').setAttribute('aria-pressed','true');
    }
    const side = node('aside','','ct-side'), head = node('div','','ct-column-head');
    const source = node('select',''), quick = node('select',''), query = node('input','');
    const feed = node('div','','ct-feed'), status = node('small','');
    const col = { side, source, filter:quick, query, feed, mirrors:new Map(), jump:true };
    const taken = new Set([chat.dataset.platformFilter || 'twitch', ...columns.map(c => c.source.value)]);
    populateSources(source, config.source || ['youtube','twitch','kick','tiktok'].find(p => !taken.has(p)) || 'mine');
    filters.forEach(label => quick.add(new Option(label, label)));
    quick.selectedIndex = config.filter || 0;
    query.type = 'search';
    query.maxLength = 320;
    query.value = config.query || '';
    query.title = queryHint;
    query.placeholder = 'Search column';
    status.setAttribute('role','status');
    const pause = button('Pause', () => {
      col.paused = !col.paused;
      pause.textContent = col.paused ? 'Resume' : 'Pause';
      pause.setAttribute('aria-pressed', String(col.paused));
      if (!col.paused) { col.jump = true; schedule(); }
    });
    const close = button('×', () => removeColumn(col));
    close.setAttribute('aria-label','Close column');
    head.append(source, pause, close);
    side.append(head, quick, query, status, feed);
    columns.push(col);
    labelColumns();
    panes.append(side);
    if (!config.source) side.scrollIntoView?.({block:'nearest',inline:'nearest'});
    source.onchange = quick.onchange = query.oninput = () => {
      try {
        col.match = compile(query.value);
        status.textContent = '';
        query.setAttribute('aria-invalid','false');
      } catch (err) {
        status.textContent = err.message;
        query.setAttribute('aria-invalid','true');
      }
      col.jump = true;
      schedule();
    };
    query.oninput();
    return col;
  }
  function toggleSplit(on) {
    if (on === !!columns.length) return;
    if (on) {
      if (!chat.dataset.platformFilter || chat.dataset.platformFilter === 'all') selectPlatform('twitch');
      addColumn();
    } else while (columns.length) removeColumn(columns.at(-1));
    $('resume').click();
  }
  function chooseTab(key) {
    const tab = Array.from($('chats').querySelectorAll('.chat-tab')).find(b => b.dataset.key === key);
    if (tab) { restoringTab = null; tab.click(); }
    else restoringTab = key;
  }
  function readLayout(name) {
    const query = search.value;
    compile(query);
    return { name, query, filter:filter.selectedIndex, platform:chat.dataset.platformFilter || 'all',
      tab:$('chats').querySelector('.chat-tab[aria-pressed=true]')?.dataset.key || 'mine',
      columns:columns.map(c => {
        compile(c.query.value);
        return { source:c.source.value, filter:c.filter.selectedIndex, query:c.query.value };
      }) };
  }
  function restore(layout) {
    if (!layout) return;
    toggleSplit(false);
    chooseTab(layout.tab);
    selectPlatform(layout.platform);
    filter.selectedIndex = layout.filter;
    search.value = layout.query;
    for (const config of layout.columns) addColumn(config);
    refresh();
  }
  const layoutsKey = () => 'zzb-chat-layouts-'+profile;
  function persist() {
    localStorage.setItem(layoutsKey(),JSON.stringify({saved, activeName, themes:[...themes]}));
  }
  function readWorkspace() {
    saved = [];
    themes.clear();
    activeName = '';
    restoringTab = null;
    try {
      const value = JSON.parse(localStorage.getItem(layoutsKey()));
      const valid = c => c && typeof c.query === 'string' && c.query.length <= 320 && Number.isInteger(c.filter)
        && c.filter >= 0 && c.filter < filters.length;
      if (Array.isArray(value?.saved)) saved = value.saved.filter(l => valid(l) && typeof l.name === 'string' &&
        typeof l.tab === 'string' && typeof l.platform === 'string' && Array.isArray(l.columns) &&
        l.columns.length <= 3 && l.columns.every(c => valid(c) && typeof c.source === 'string')).slice(0,20);
      if (saved.some(layout => layout.name === value?.activeName)) activeName = value.activeName;
      for (const [id,t] of value?.themes || []) if (typeof id === 'string' && Number.isInteger(t.size) &&
        t.size >= 11 && t.size <= 32 && /^#[0-9a-f]{6}$/i.test(t.accent)) themes.set(id,t);
    } catch { /* corrupt or unavailable device storage */ }
  }
  // A portable package is an allowlist, never a copy of settings or browser storage.
  const themeFields = ['size','gap','font','accent','mention','badges','avatars','compact'];
  const sourcesAllowed = platforms.map(name => name.toLowerCase());
  function currentTheme() {
    return Object.fromEntries(themeFields.map(key => [key, ['size','gap'].includes(key) ? Number(options[key]) : options[key]]));
  }
  function portablePackage(kind, searches) {
    const pkg = { format:'zerozero.chat', version:1 };
    if (kind !== 'layout') pkg.theme = currentTheme();
    if (kind !== 'theme') {
      const primary = chat.dataset.platformFilter || 'all';
      const pane = (source, index, value) => ({source,filter:flags[index],query:searches ? value : ''});
      pkg.layout = [pane(primary,filter.selectedIndex,search.value),...columns.map(c =>
        pane(c.source.value.startsWith('chat:') ? 'unassigned' : c.source.value,c.filter.selectedIndex,c.query.value))];
    }
    return validatePackage(pkg);
  }
  function validatePackage(pkg) {
    function fields(value, allowed) {
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !allowed.includes(k)))
        throw Error('Unsupported package fields.');
    }
    fields(pkg,['format','version','theme','layout']);
    if (pkg.format !== 'zerozero.chat' || pkg.version !== 1 || (!pkg.theme && !pkg.layout))
      throw Error('Choose a version 1 zerozero.chat package.');
    if ('theme' in pkg) {
      const t = pkg.theme;
      fields(t,themeFields);
      if (!Number.isInteger(t.size) || t.size < 11 || t.size > 32 || !Number.isInteger(t.gap) || t.gap < 2 || t.gap > 24 ||
          !['inherit','Arial','Verdana','Georgia','monospace'].includes(t.font) ||
          ![t.accent,t.mention].every(c => typeof c === 'string' && /^#[a-f0-9]{6}$/i.test(c)) ||
          ![t.avatars,t.badges,t.compact].every(b => typeof b === 'boolean')) throw Error('Invalid theme values.');
    }
    if ('layout' in pkg) {
      if (!Array.isArray(pkg.layout) || pkg.layout.length < 1 || pkg.layout.length > 4) throw Error('Use one to four columns.');
      pkg.layout.forEach((column,i) => {
        fields(column,['source','filter','query']);
        const allowed = i ? ['mine','unassigned',...sourcesAllowed] : ['all',...sourcesAllowed];
        if (!allowed.includes(column.source) || !flags.includes(column.filter) || typeof column.query !== 'string' ||
            /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(column.query)) throw Error('Invalid column settings.');
        compile(column.query);
      });
    }
    return pkg;
  }
  function installPackage(pkg, title) {
    validatePackage(pkg);
    let layout;
    if (pkg.layout) {
      if (!title || title.length > 40) throw Error('Enter a local name up to 40 characters.');
      if (saved.some(l => l.name === title)) throw Error('Choose a new name to keep your existing layout.');
      if (saved.length >= 20) throw Error('Remove a layout before importing another.');
      const [main,...others] = pkg.layout;
      layout = { name:title, platform:main.source, tab:'mine', query:main.query, filter:flags.indexOf(main.filter),
        columns:others.map(c => ({source:c.source,filter:flags.indexOf(c.filter),query:c.query})) };
    }
    const next = { ...options, ...pkg.theme };
    const before = localStorage.getItem(storageKey());
    try {
      if (pkg.theme) localStorage.setItem(storageKey(),JSON.stringify(next));
      if (layout) localStorage.setItem(layoutsKey(),JSON.stringify({ saved:[...saved,layout],activeName:title,themes:[...themes] }));
    } catch {
      if (pkg.theme) {
        try { localStorage.setItem(storageKey(),before || '{}'); } catch {}
      }
      throw Error('Could not save on this device.');
    }
    if (pkg.theme) { options = next; configure(); }
    if (layout) { saved.push(layout); activeName = title; restore(layout); }
  }
  function packages() {
    openModal('Share chat setup');
    const back = button('Back to layouts', () => $('ct-layouts').click());
    const kind = node('select','');
    kind.setAttribute('aria-label','What to export');
    kind.add(new Option('Layout and theme','both'));
    kind.add(new Option('Layout only','layout'));
    kind.add(new Option('Theme only','theme'));
    const consent = node('input','');
    consent.type = 'checkbox';
    const include = node('label','');
    include.append(consent,' Include search text, which can contain names and private phrases');
    const output = node('textarea','');
    output.readOnly = true;
    output.rows = 5;
    output.setAttribute('aria-label','Export preview');
    const preview = () => {
      include.hidden = kind.value === 'theme';
      try {
        output.value = JSON.stringify(portablePackage(kind.value,consent.checked),null,2);
        download.disabled = false;
      } catch (err) { output.value = err.message; download.disabled = true; }
    };
    const download = button('Download JSON', () => {
      const link = node('a','');
      link.download = 'zerozero-chat.json';
      link.href = URL.createObjectURL(new Blob([output.value],{type:'application/json'}));
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href),1000);
    });
    consent.onchange = kind.onchange = preview;
    preview();
    const row = node('div','','ct-actions');
    row.append(kind,download);
    modal.append(back,node('h3','Export current chat setup'),
      node('p','No chat history, accounts, channel IDs, notes, ignore lists, or notification rules. Guest channels become unassigned. Only the default chat theme is shared.'),row,include,output);
    const file = node('input','');
    file.type = 'file';
    file.accept = '.json,application/json';
    file.setAttribute('aria-label','Choose chat package');
    const review = node('section','');
    let selection = 0;
    file.onchange = async () => {
      const selected = file.files[0], current = ++selection;
      review.replaceChildren();
      if (!selected) return;
      try {
        if (selected.size > 16384) throw Error('Choose a JSON file up to 16 KiB.');
        const pkg = validatePackage(JSON.parse(await selected.text()));
        if (selection !== current || !modal.open || modalPage !== 'Share chat setup') return;
        review.append(node('h3','Review changes'),node('p','Local appearance and filters only. No code, network permissions, messages or moderation actions.'));
        if (pkg.theme) {
          const t = pkg.theme;
          review.append(node('p','Replace default appearance with '+t.size+'px '+t.font+', '+t.gap+'px spacing, highlight '+t.accent+
            ', mention '+t.mention+', badges '+(t.badges?'on':'off')+', avatars '+(t.avatars?'on':'off')+', compact '+(t.compact?'on':'off')+'.'));
        }
        const title = node('input','');
        if (pkg.layout) {
          review.append(node('p','Adds a layout and opens it with your main chat. Filters can hide messages.'));
          for (const c of pkg.layout) review.append(node('p',c.source+' · '+filters[flags.indexOf(c.filter)]+' · '+(c.query || 'No search')));
          title.maxLength = 40;
          title.placeholder = 'New layout name';
          title.setAttribute('aria-label','New layout name');
          review.append(title);
        }
        const status = node('p','');
        status.setAttribute('role','alert');
        review.append(button('Apply reviewed changes', () => {
          try { installPackage(pkg,title.value.trim()); $('ct-layouts').click(); }
          catch (err) { status.textContent = err.message; }
        }),status);
      } catch (err) {
        if (current === selection) review.textContent = err instanceof SyntaxError ? 'Invalid JSON.' : err.message;
      }
    };
    modal.append(node('h3','Import a chat setup'),file,review);
  }
  const docks = $('open-obs-docks');
  docks.hidden = false;
  docks.onclick = () => {
    if (concealed) return;
    openModal('OBS docks');
    dockLinks();
  };
  function dockLinks() {
    if (!enabled) {
      modal.append(node('p','Turn on Advanced chat tools in Profile > Features for this profile, then reopen OBS docks.'));
      return;
    }
    modal.append(node('p','In OBS on this computer, open Docks > Custom Browser Docks. Add a name and paste one URL per row. Click Apply, then drag each dock into place.'),
      node('p','Keep zerozero.bot running. These read-only docks follow your active profile. Keep them off stream. Events appear as they happen.'));
    for (const [feed,title] of [['chat-only','Chat only'],['events','Events only'],['chat','Chat and events'],['arrivals','Follows and raids']]) {
      const url = node('input','');
      url.readOnly = true;
      url.value = location.origin+'/dock.html?feed='+feed;
      url.setAttribute('aria-label',title+' URL');
      url.onclick = () => url.select();
      const copy = button('Copy OBS dock URL',async () => {
        try { await navigator.clipboard.writeText(url.value); copy.textContent = 'Copied'; }
        catch { url.select(); copy.textContent = 'Select and copy'; }
      });
      const row = node('div','','ct-actions');
      copy.setAttribute('aria-label','Copy OBS dock URL for '+title);
      row.append(node('strong',title),url,copy);
      modal.append(row);
    }
    const status = node('p','Sends the main chat font, size, spacing, badges and compact mode for this session. No personal rules or notes.');
    status.setAttribute('role','status');
    const sync = button('Sync dock appearance',async () => {
      sync.disabled = true;
      try {
        const {size,gap,font,badges,compact} = options;
        const response = await fetch('/api/chat/dock-style',{ method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({profile,size:Number(size),gap:Number(gap),font,badges,compact}) });
        if (!response.ok) throw Error();
        status.textContent = 'Appearance synced for this session. New docks will use it too.';
      } catch { status.textContent = 'Could not sync. Check your profile and try again.'; }
      finally { sync.disabled = false; }
    });
    modal.append(status,sync);
  }
  $('ct-layouts').onclick = () => {
    if (concealed) return;
    openModal('Chat layouts');
    const controls = node('div','','ct-actions');
    const add = button('Add column', () => { addColumn(); modal.close(); });
    add.disabled = columns.length >= 3;
    const reset = button('Single chat', () => {
      toggleSplit(false);
      activeName = '';
      try { persist(); } catch { notice.textContent = 'Could not save on this device.'; return; }
      modal.close();
    });
    controls.append(node('strong', (columns.length+1)+' of 4 columns'), add, reset);
    const name = node('input','');
    name.placeholder = 'Name this layout';
    name.maxLength = 40;
    name.setAttribute('aria-label','Layout name');
    const notice = node('p','');
    notice.setAttribute('role','status');
    const store = action => {
      try { action(); persist(); $('ct-layouts').click(); }
      catch (err) { notice.textContent = err.message; }
    };
    const save = button('Save layout', () => store(() => {
      const title = name.value.trim();
      if (!title) throw Error('Enter a layout name.');
      if (saved.some(l => l.name === title)) throw Error('Choose Update to replace an existing layout.');
      if (saved.length >= 20) throw Error('Remove a layout before saving another.');
      saved.push(readLayout(title));
      activeName = title;
    }));
    const row = node('div','','ct-actions');
    row.append(name, save);
    modal.append(controls,node('p','Each column has its own source, filter and search. The main column keeps the moderation controls. Extra columns show the latest 250 matches.'),
      button('Share or import a setup',packages),
      node('h3','Saved layouts'),node('p','The last saved or opened layout returns when you reopen this profile on this device.'),row,notice);
    for (const layout of saved) {
      const box = node('div','','ct-actions');
      const open = button('Open', () => {
        try { restore(layout); activeName = layout.name; persist(); modal.close(); }
        catch { notice.textContent = 'Could not restore this layout.'; }
      });
      const update = button('Update', () => store(() => {
        Object.assign(layout,readLayout(layout.name));
        activeName = layout.name;
      }));
      const remove = button('Remove', () => store(() => {
        saved = saved.filter(l => l !== layout);
        if (activeName === layout.name) activeName = '';
      }));
      box.append(node('strong',layout.name+(activeName === layout.name ? ' ✓' : '')), open, update, remove);
      modal.append(box);
    }
    const theme = node('div','','ct-actions');
    const presets = node('div','','ct-actions');
    for (const [label,accent,mention,font,size,gap,compact] of [
      ['Original','#e8a83a','#8582ff','inherit',15,8,false],
      ['Ocean','#25c2be','#659cff','Verdana',16,9,false],
      ['Sunset','#f28564','#ff83c0','Georgia',17,10,false],
      ['Compact','#71deac','#baa5ff','monospace',13,4,true],
    ]) {
      const preset = button(label,() => {
        try {
          installPackage({format:'zerozero.chat', version:1, theme:{...currentTheme(),accent,mention,font,size,gap,compact}});
          channel.onchange();
          notice.textContent = label+' applied.';
        } catch (err) { notice.textContent = err.message; }
      });
      preset.style.setProperty('border-color',accent);
      presets.append(preset);
    }
    const channel = node('select',''), size = node('input',''), color = node('input','');
    channel.setAttribute('aria-label','Channel appearance');
    size.setAttribute('aria-label','Text size in pixels');
    color.setAttribute('aria-label','Highlight color');
    populateSources(channel, 'twitch', true);
    Object.assign(size,{type:'number',min:11,max:32});
    color.type = 'color';
    channel.onchange = () => {
      const t = themes.get(channel.value);
      size.value = t?.size || options.size;
      color.value = t?.accent || options.accent;
    };
    channel.onchange();
    const applyTheme = clear => {
      if (!clear && (!size.value || !size.checkValidity())) { size.reportValidity(); return; }
      if (clear) themes.delete(channel.value);
      else themes.set(channel.value,{ size:Number(size.value), accent:color.value });
      try { persist(); refresh(true); channel.onchange(); notice.textContent = 'Channel appearance saved.'; }
      catch { notice.textContent = 'Could not save on this device.'; }
    };
    theme.append(channel,size,color,button('Apply',()=>applyTheme(false)),button('Reset',()=>applyTheme(true)));
    modal.append(node('h3','Chat themes'),presets,node('h3','Channel appearance'),node('p','Text size and highlight color follow this channel across layouts.'),theme,node('h3','Search examples'),node('p',queryHint));
    modal.append(node('h3','OBS docks'));
    dockLinks();
  };
  $('ct-split').onclick = () => columns.length ? addColumn() : toggleSplit(true);
  $('desk-filter').addEventListener('click', schedule);
  $('chats').addEventListener('click', () => { restoringTab = null; schedule(); });
  window.addEventListener('chat-row', ({detail:d}) => {
    if (!enabled) return;
    annotate(d);
    attach(d);
    applyFilter(d);
    if (!d.restored && live && !concealed && available(d) && (d.mention || d.alert)) {
      unread.add(d.row);
      if (unread.size > 500) unread.delete(unread.values().next().value);
      if (d.alert) { chime(); notifyDesktop(); }
    }
    schedule();
  });
  window.addEventListener('chat-settings', ({detail}) => { channels = detail; modal.close(); configure(); });
  window.addEventListener('chat-emotes-ready', () => queueMicrotask(() => refresh()));
  window.addEventListener('chat-replay', () => { live = false; });
  window.addEventListener('zzb-event', ({ detail: ev }) => {
    if (ev.type === 'chat-live') live = true;
    if (ev.type === 'obs' && ev.status === 'connected') {
      broadcasting = ev.streaming || ev.recording;
      privacy();
    }
    if (ev.type === 'other-chats') { friends = ev.on ? ev.chats : []; sources(); schedule(); }
    if (ev.type === 'moderation' || ev.type === 'other-chat') {
      const moderation = ev.type === 'moderation' || ev.event?.type === 'moderation';
      if (moderation && (modalPage === 'Conversation' || modalPage === 'Link preview')) modal.close();
      if (moderation) refresh();
      schedule();
    }
  });
  function start(on, id) {
    const changed = profile !== id || enabled !== on;
    enabled = on;
    profile = id;
    tools.hidden = !enabled;
    options = { ...defaults };
    try { Object.assign(options, JSON.parse(localStorage.getItem(storageKey()))); } catch {}
    if (changed) {
      closeNotification();
      lastAlert = 0;
      unread.clear();
      toggleSplit(false);
      readWorkspace();
    }
    if (!enabled) {
      prefs.close(); modal.close(); toggleSplit(false); paused = false;
      search.value = ''; filter.selectedIndex = 0;
    }
    configure();
    if (enabled && changed && activeName) {
      const reopen = () => {
        if (enabled && profile === id) restore(saved.find(layout => layout.name === activeName));
      };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',reopen,{once:true});
      else reopen();
    }
    for (const d of visibleRows()) {
      if (enabled) attach(d);
      else if (d.attached) {
        d.row.querySelectorAll('.ct-first,.ct-parent,.ct-link,.ct-reply').forEach(el => el.remove());
        const user = d.row.querySelector('.user');
        user.removeAttribute('role'); user.removeAttribute('tabindex');
        user.onclick = user.onkeydown = null;
        d.parentRow = d.parentButton = undefined;
        d.attached = false;
      }
    }
  }
  window.addEventListener('chat-tools', ({detail}) => start(detail.enabled, detail.profile));
  if (window.chatProfile) start(window.chatToolsEnabled, window.chatProfile);
  document.addEventListener('keydown', e => {
    if (!enabled || e.repeat || document.querySelector('dialog[open]')) return;
    const key = e.key.toLowerCase();
    const column = columns.find(col => col.side === e.target.closest('.ct-side'));
    if ((e.ctrlKey || e.metaKey) && key === 'f' && !concealed) {
      const input = column?.query || search;
      input.focus(); input.select();
    }
    else if (key === 'escape' && column) { column.query.value = ''; column.filter.selectedIndex = 0; column.query.oninput(); }
    else if (key === 'escape' && (search.value || filter.selectedIndex)) { search.value = ''; filter.selectedIndex = 0; refresh(); }
    else if (e.altKey && key === options.keyPrivacy.toLowerCase()) { options.streamer = !options.streamer; save(); }
    else if (concealed || e.target.closest('input,textarea,select,[contenteditable]')) return;
    else if (key === 'end' && column) { column.jump = true; schedule(); }
    else if (key === 'end') $('resume').click();
    else if (e.altKey && key === options.keySplit.toLowerCase()) $('ct-split').click();
    else if (e.altKey && key === options.keyPause.toLowerCase()) $('ct-pause').click();
    else if (e.altKey && key === options.keyCompose.toLowerCase()) $('chat-input')?.focus();
    else if (e.altKey && key === options.keyInbox.toLowerCase()) $('ct-inbox').click();
    else if (e.altKey && key === options.keyLayouts.toLowerCase()) $('ct-layouts').click();
    else if (e.altKey && key === options.keyColumn.toLowerCase()) addColumn()?.query.focus();
    else if (e.altKey && key === options.keySearch.toLowerCase()) { search.focus(); search.select(); }
    else if (e.altKey && key === options.keyLatest.toLowerCase()) $('resume').click();
    else return;
    e.preventDefault();
  });
})();
