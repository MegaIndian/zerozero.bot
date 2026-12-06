// Commands window: make chat commands like !link, and see each time one runs.
// Builds its own button and window, so the page layout only needs this script.
(() => {
  const overlay = new URLSearchParams(location.search).has('overlay');
  const chat = document.getElementById('chat');

  // ---------- command lines in the chat list ----------
  const RESULT_TEXT = {
    sent: 'answered',
    cooldown: 'skipped',
    'not-allowed': 'skipped',
    'not-connected': 'not posted',
    'app-only': 'shown here only',
    error: 'failed',
  };
  function addCommandLine(ev) {
    if (!chat) return;
    const nearBottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 40;
    const row = document.createElement('div');
    row.className = `cmd-line ${ev.result}`;
    const time = document.createElement('span');
    time.className = 'time';
    time.textContent = new Date(ev.time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const head = document.createElement('span');
    head.className = 'cmd-head';
    head.textContent = ev.source === 'timer'
      ? `⏱ ${ev.trigger} · ${ev.result === 'sent' ? 'posted' : 'failed'}`
      : `${ev.trigger} by ${ev.user} · ${RESULT_TEXT[ev.result] || ev.result}`;
    row.append(time, head);
    if (ev.result !== 'sent') {
      const why = document.createElement('span');
      why.className = 'cmd-why';
      why.textContent = ` (${ev.detail})`;
      row.append(why);
    }
    if (ev.reply && ev.result !== 'sent') {
      const reply = document.createElement('div');
      reply.className = 'cmd-reply';
      reply.textContent = ev.reply;
      row.append(reply);
    }
    chat.querySelector('.empty')?.remove();
    chat.append(row);
    if (nearBottom) chat.scrollTop = chat.scrollHeight;
  }

  if (overlay) return; // the on-stream overlay shows chat only

  // ---------- styles and the button ----------
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = '/commands.css';
  document.head.append(css);

  const anchor = document.getElementById('open-predictions');
  const openBtn = document.createElement('button');
  openBtn.type = 'button';
  openBtn.id = 'open-commands';
  openBtn.className = anchor?.className ?? '';
  if (anchor?.querySelector('.ico')) {
    const ico = document.createElement('span');
    ico.className = 'ico';
    ico.setAttribute('aria-hidden', 'true');
    ico.textContent = '!';
    openBtn.append(ico);
  }
  openBtn.append('Commands');
  if (anchor) anchor.after(openBtn);
  else document.body.prepend(openBtn);

  // ---------- the window ----------
  const dlg = document.createElement('dialog');
  dlg.id = 'commands';
  dlg.className = 'wide';
  dlg.setAttribute('aria-labelledby', 'cmd-title');
  dlg.innerHTML = `
    <div class="dlg-head">
      <h2 id="cmd-title">Chat commands</h2>
      <button type="button" id="cmd-close" aria-label="Close">✕</button>
    </div>
    <div id="cmd-send" class="cmd-send"></div>

    <div class="cmd-tabs" role="tablist">
      <button type="button" role="tab" data-tab="commands">Commands</button>
      <button type="button" role="tab" data-tab="timers">Timed messages</button>
    </div>

    <section id="tmr-list-view" hidden>
      <p class="hint" id="tmr-live"></p>
      <div id="tmr-list" class="cmd-list"></div>
      <div class="row"><button type="button" class="primary" id="tmr-new">+ New timed message</button></div>
    </section>

    <form id="tmr-form" hidden>
      <label>Name <input name="name" placeholder="Socials" maxlength="40" autocomplete="off"></label>
      <label>Message <span class="count" id="tmr-count"></span>
        <textarea name="message" rows="3" placeholder="Follow me on Instagram: https://example.com" required></textarea>
      </label>
      <p class="hint">Fill-ins: {channel}, {count} (times posted), {random:a|b|c} (one at random).</p>
      <div class="tmr-grid">
        <label>Post every (minutes) <input name="intervalMinutes" type="number" min="1" max="1440" value="15"></label>
        <label>Only after this many chat messages <input name="minChatLines" type="number" min="0" max="1000" value="5"></label>
      </div>
      <label class="inline"><input type="checkbox" name="onlyWhenLive" checked> Only while I'm live on Twitch</label>
      <div class="row">
        <button type="button" id="tmr-cancel">Cancel</button>
        <button class="primary">Save timed message</button>
      </div>
    </form>

    <section id="cmd-list-view">
      <div id="cmd-list" class="cmd-list"></div>
      <div class="row"><button type="button" class="primary" id="cmd-new">+ New command</button></div>
    </section>

    <form id="cmd-form" hidden>
      <label>Command
        <input name="trigger" placeholder="!link" autocomplete="off" required>
      </label>
      <label>What the bot says <span class="count" id="cmd-count"></span>
        <textarea name="response" rows="3" placeholder="Here's the link: https://example.com" required></textarea>
      </label>
      <div class="cmd-vars" id="cmd-vars" aria-label="Insert a fill-in"></div>
      <div class="cmd-preview">
        <label>Try it
          <input id="cmd-try" placeholder="!link" autocomplete="off">
        </label>
        <p id="cmd-preview-out" class="cmd-preview-out"></p>
      </div>
      <details class="cmd-more">
        <summary>More options</summary>
        <label>Also answers to <input name="aliases" placeholder="!discord !socials" autocomplete="off"></label>
        <label>Who can use it
          <select name="permission">
            <option value="everyone">Everyone</option>
            <option value="subs">Subs, VIPs, members and mods</option>
            <option value="mods">Mods and you</option>
            <option value="streamer">Only you</option>
          </select>
        </label>
        <label>Wait between uses (seconds)
          <input name="cooldownSeconds" type="number" min="0" max="3600" value="5">
        </label>
        <fieldset class="cmd-platforms">
          <legend>Answer on</legend>
          <label class="inline"><input type="checkbox" name="twitch" checked> Twitch</label>
          <label class="inline"><input type="checkbox" name="youtube" checked> YouTube <small>(shown in the app only for now)</small></label>
        </fieldset>
      </details>
      <div class="row">
        <button type="button" id="cmd-cancel">Cancel</button>
        <button class="primary">Save command</button>
      </div>
    </form>
    <p class="error" id="cmd-error" hidden></p>`;
  document.body.append(dlg);

  const $ = (id) => document.getElementById(id);
  const form = $('cmd-form');
  const VARS = [
    ['{user}', 'who typed it'],
    ['{target}', 'the @name they typed, or them'],
    ['{args}', 'everything after the command'],
    ['{count}', 'times it has been used'],
    ['{random:a|b|c}', 'one of these at random'],
  ];

  let commands = [];
  let send = { signedIn: false, canSend: false };
  let auth = { status: 'signed-out' };
  let botAuth = { status: 'signed-out' };
  let editing = null; // id, or '' for a new one
  let armedDelete = null;
  let tab = 'commands';
  let timers = [];
  let timerLive = false;
  let editingTimer = null; // id, or '' for a new one

  const post = async (path, body = {}) => {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong.');
    return data;
  };
  const showError = (msg) => {
    $('cmd-error').hidden = !msg;
    $('cmd-error').textContent = msg || '';
  };

  async function refresh() {
    const data = await fetch('/api/commands').then((r) => r.json());
    commands = data.commands;
    send = data.send;
    render();
  }

  // ---------- can the bot post? ----------
  function renderSend() {
    const box = $('cmd-send');
    box.replaceChildren();
    const btn = (label, fn, cls = '') => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      if (cls) b.className = cls;
      b.onclick = () => Promise.resolve(fn()).catch((e) => showError(e.message));
      return b;
    };
    const line = (...items) => {
      const p = document.createElement('p');
      p.append(...items);
      box.append(p);
      return p;
    };
    const codeLine = (a, cancelPath, who) => {
      const link = document.createElement('a');
      link.href = a.verificationUri || 'https://www.twitch.tv/activate';
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = 'twitch.tv/activate';
      const code = document.createElement('b');
      code.className = 'cmd-code';
      code.textContent = a.userCode || '';
      line(`${who}: open `, link, ' and approve this code: ', code, btn('Cancel', () => post(cancelPath)));
    };

    // Who posts the replies
    box.dataset.state = send.canSend ? 'ok' : 'warn';
    const who = document.createElement('b');
    who.textContent = send.sender ? send.sender.login : 'nobody yet';
    line(
      'Replies post as ',
      who,
      send.sender?.role === 'bot' ? ' (bot account)' : send.sender ? ' (your main account)' : '',
      send.channel ? ` in #${send.channel}.` : '. Set your Twitch channel under Channels.',
    );

    // Bot account (optional)
    if (botAuth.status === 'pending') {
      codeLine(botAuth, '/api/twitch/bot/cancel', 'Bot account');
      const hint = line('Use a private window (or one signed in to the bot) so you approve as the bot, not your main account.');
      hint.className = 'hint';
    } else if (send.bot) {
      line(`Bot account: ${send.bot.login} `, btn('Disconnect', () => post('/api/twitch/bot/logout')));
      const hint = line(`Make it a mod in your channel (type /mod ${send.bot.login} in your chat) so slow mode and follower-only chat never block it.`);
      hint.className = 'hint';
    } else {
      line(
        'Bot account: none. ',
        btn('Connect a bot account', async () => {
          const a = await post('/api/twitch/bot/login');
          botAuth = a;
          renderSend();
        }),
      );
    }

    // Main account fallback
    if (auth.status === 'pending') {
      codeLine(auth, '/api/twitch/cancel', 'Main account');
    } else if (!send.bot && !send.mainCanSend) {
      line(
        send.signedIn ? 'Or reconnect your main account once so it may post: ' : 'Or reply from your main account: ',
        btn(send.signedIn ? 'Reconnect Twitch' : 'Connect Twitch', () => post('/api/twitch/login')),
      );
    }
  }


  // ---------- list ----------
  function renderList() {
    const list = $('cmd-list');
    list.replaceChildren();
    if (!commands.length) {
      const p = document.createElement('p');
      p.className = 'hint';
      p.textContent = 'No commands yet. Make one, like !link that posts a clickable link in chat.';
      list.append(p);
      return;
    }
    for (const c of [...commands].sort((a, b) => a.trigger.localeCompare(b.trigger))) {
      const row = document.createElement('div');
      row.className = `cmd-row${c.enabled ? '' : ' off'}`;

      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.checked = c.enabled;
      toggle.title = c.enabled ? 'On' : 'Off';
      toggle.setAttribute('aria-label', `${c.trigger} on`);
      toggle.onchange = () => save({ ...c, enabled: toggle.checked }).catch((e) => showError(e.message));

      const main = document.createElement('div');
      main.className = 'cmd-main';
      const name = document.createElement('b');
      name.textContent = [c.trigger, ...c.aliases].join('  ');
      const text = document.createElement('span');
      text.className = 'cmd-text';
      text.textContent = c.response;
      main.append(name, text);

      const meta = document.createElement('span');
      meta.className = 'cmd-meta';
      meta.textContent = `${c.uses} use${c.uses === 1 ? '' : 's'}`;

      const edit = document.createElement('button');
      edit.type = 'button';
      edit.textContent = 'Edit';
      edit.onclick = () => openForm(c);

      const del = document.createElement('button');
      del.type = 'button';
      del.className = armedDelete === c.id ? 'danger' : '';
      del.textContent = armedDelete === c.id ? 'Sure?' : 'Delete';
      del.onclick = async () => {
        if (armedDelete !== c.id) {
          armedDelete = c.id;
          return renderList();
        }
        armedDelete = null;
        try {
          commands = (await post('/api/commands/delete', { id: c.id })).commands;
          render();
        } catch (e) {
          showError(e.message);
        }
      };
      row.append(toggle, main, meta, edit, del);
      list.append(row);
    }
  }

  function render() {
    renderSend();
    for (const b of dlg.querySelectorAll('.cmd-tabs button')) {
      b.setAttribute('aria-selected', String(b.dataset.tab === tab));
      b.classList.toggle('active', b.dataset.tab === tab);
    }
    const cmdForm = tab === 'commands' && editing !== null;
    const tmrForm = tab === 'timers' && editingTimer !== null;
    form.hidden = !cmdForm;
    $('cmd-list-view').hidden = tab !== 'commands' || cmdForm;
    $('tmr-form').hidden = !tmrForm;
    $('tmr-list-view').hidden = tab !== 'timers' || tmrForm;
    if (tab === 'commands' && !cmdForm) renderList();
    if (tab === 'timers' && !tmrForm) renderTimers();
  }

  // ---------- form ----------
  for (const [token, what] of VARS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = token;
    b.title = `Insert ${what}`;
    b.onclick = () => {
      const t = form.response;
      const at = t.selectionStart ?? t.value.length;
      t.setRangeText(token, at, t.selectionEnd ?? at, 'end');
      t.focus();
      updatePreview();
    };
    $('cmd-vars').append(b);
  }

  function openForm(c) {
    editing = c ? c.id : '';
    showError('');
    form.trigger.value = c?.trigger ?? '';
    form.response.value = c?.response ?? '';
    form.aliases.value = (c?.aliases ?? []).join(' ');
    form.permission.value = c?.permission ?? 'everyone';
    form.cooldownSeconds.value = c?.cooldownSeconds ?? 5;
    form.twitch.checked = !c || c.platforms.includes('twitch');
    form.youtube.checked = !c || c.platforms.includes('youtube');
    $('cmd-try').value = '';
    render();
    updatePreview();
    form.trigger.focus();
  }

  let previewTimer;
  function updatePreview() {
    $('cmd-count').textContent = `${form.response.value.length}/500`;
    const trigger = form.trigger.value.trim() || '!command';
    $('cmd-try').placeholder = `${trigger.startsWith('!') ? trigger : `!${trigger}`} @someone`;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(async () => {
      const out = $('cmd-preview-out');
      if (!form.response.value.trim()) {
        out.textContent = '';
        return;
      }
      try {
        const { reply } = await post('/api/commands/preview', {
          response: form.response.value,
          input: $('cmd-try').value || $('cmd-try').placeholder,
        });
        out.textContent = `Bot: ${reply}`;
      } catch {
        out.textContent = '';
      }
    }, 150);
  }
  form.addEventListener('input', updatePreview);
  $('cmd-try').addEventListener('input', updatePreview);

  async function save(body) {
    const data = await post('/api/commands/save', body);
    commands = data.commands;
    return data.command;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    const existing = commands.find((c) => c.id === editing);
    try {
      await save({
        id: editing || undefined,
        trigger: form.trigger.value,
        response: form.response.value,
        aliases: form.aliases.value,
        permission: form.permission.value,
        cooldownSeconds: Number(form.cooldownSeconds.value),
        platforms: ['twitch', 'youtube'].filter((p) => form[p].checked),
        enabled: existing ? existing.enabled : true,
      });
      editing = null;
      render();
    } catch (err) {
      showError(err.message);
    }
  });
  $('cmd-cancel').onclick = () => {
    editing = null;
    showError('');
    render();
  };
  $('cmd-new').onclick = () => openForm(null);
  $('cmd-close').onclick = () => dlg.close();
  dlg.addEventListener('close', () => {
    editing = null;
    editingTimer = null;
    armedDelete = null;
  });

  openBtn.addEventListener('click', async () => {
    showError('');
    editing = null;
    editingTimer = null;
    dlg.showModal();
    await refresh().catch((e) => showError(e.message));
    await refreshTimers().catch((e) => showError(e.message));
  });

  // ---------- timed messages ----------
  const tform = $('tmr-form');
  let armedTimerDelete = null;

  async function refreshTimers() {
    const data = await fetch('/api/timers').then((r) => r.json());
    timers = data.timers;
    timerLive = data.state.live;
    render();
  }

  const mins = (sec) => (sec <= 0 ? 'now' : sec < 60 ? `${sec} s` : `${Math.ceil(sec / 60)} min`);

  function renderTimers() {
    $('tmr-live').textContent = timerLive
      ? 'You are live on Twitch, so timed messages are running.'
      : 'You are offline on Twitch. Messages set to "only while live" wait until you go live.';
    const list = $('tmr-list');
    list.replaceChildren();
    if (!timers.length) {
      const p = document.createElement('p');
      p.className = 'hint';
      p.textContent = 'No timed messages yet. Make one, like your socials link every 15 minutes.';
      list.append(p);
      return;
    }
    for (const t of timers) {
      const row = document.createElement('div');
      row.className = `cmd-row${t.enabled ? '' : ' off'}`;

      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.checked = t.enabled;
      toggle.setAttribute('aria-label', `${t.name} on`);
      toggle.onchange = () => saveTimer({ ...t, enabled: toggle.checked }).then(refreshTimers).catch((e) => showError(e.message));

      const main = document.createElement('div');
      main.className = 'cmd-main';
      const name = document.createElement('b');
      name.textContent = t.name;
      const text = document.createElement('span');
      text.className = 'cmd-text';
      text.textContent = t.message;
      const meta = document.createElement('span');
      meta.className = 'cmd-text';
      const waiting = t.minChatLines > 0 ? ` · after ${t.minChatLines} chat messages (${Math.min(t.linesSince, t.minChatLines)} so far)` : '';
      const next = !t.enabled ? 'off' : t.onlyWhenLive && !timerLive ? 'waits for live' : `next in ${mins(t.nextInSeconds)}`;
      meta.textContent = `every ${t.intervalMinutes} min${waiting} · ${next} · posted ${t.posts}×`;
      main.append(name, text, meta);

      const now = document.createElement('button');
      now.type = 'button';
      now.textContent = 'Post now';
      now.onclick = async () => {
        showError('');
        try {
          timers = (await post('/api/timers/post', { id: t.id })).timers;
          renderTimers();
        } catch (e) {
          showError(e.message);
        }
      };

      const edit = document.createElement('button');
      edit.type = 'button';
      edit.textContent = 'Edit';
      edit.onclick = () => openTimerForm(t);

      const del = document.createElement('button');
      del.type = 'button';
      del.className = armedTimerDelete === t.id ? 'danger' : '';
      del.textContent = armedTimerDelete === t.id ? 'Sure?' : 'Delete';
      del.onclick = async () => {
        if (armedTimerDelete !== t.id) {
          armedTimerDelete = t.id;
          return renderTimers();
        }
        armedTimerDelete = null;
        try {
          timers = (await post('/api/timers/delete', { id: t.id })).timers;
          renderTimers();
        } catch (e) {
          showError(e.message);
        }
      };
      row.append(toggle, main, now, edit, del);
      list.append(row);
    }
  }

  function openTimerForm(t) {
    editingTimer = t ? t.id : '';
    showError('');
    tform.name.value = t?.name ?? '';
    tform.message.value = t?.message ?? '';
    tform.intervalMinutes.value = t?.intervalMinutes ?? 15;
    tform.minChatLines.value = t?.minChatLines ?? 5;
    tform.onlyWhenLive.checked = t ? t.onlyWhenLive : true;
    $('tmr-count').textContent = `${tform.message.value.length}/500`;
    render();
    tform.message.focus();
  }

  async function saveTimer(body) {
    const data = await post('/api/timers/save', body);
    timers = data.timers;
    return data.timer;
  }

  tform.addEventListener('input', () => {
    $('tmr-count').textContent = `${tform.message.value.length}/500`;
  });
  tform.addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    const existing = timers.find((t) => t.id === editingTimer);
    try {
      await saveTimer({
        id: editingTimer || undefined,
        name: tform.name.value,
        message: tform.message.value,
        intervalMinutes: Number(tform.intervalMinutes.value),
        minChatLines: Number(tform.minChatLines.value),
        onlyWhenLive: tform.onlyWhenLive.checked,
        enabled: existing ? existing.enabled : true,
      });
      editingTimer = null;
      await refreshTimers();
    } catch (err) {
      showError(err.message);
    }
  });
  $('tmr-cancel').onclick = () => {
    editingTimer = null;
    showError('');
    render();
  };
  $('tmr-new').onclick = () => openTimerForm(null);
  for (const b of dlg.querySelectorAll('.cmd-tabs button')) {
    b.onclick = () => {
      tab = b.dataset.tab;
      showError('');
      if (tab === 'timers') refreshTimers().catch((e) => showError(e.message));
      else render();
    };
  }
  // Keep the "next in" times fresh while the window is open.
  setInterval(() => {
    if (dlg.open && tab === 'timers' && editingTimer === null) refreshTimers().catch(() => {});
  }, 15_000);

  window.addEventListener('zzb-event', (e) => {
    const ev = e.detail;
    if (ev.type === 'command' && ev.source === 'timer') {
      addCommandLine(ev);
      if (dlg.open && tab === 'timers' && editingTimer === null) refreshTimers().catch(() => {});
    } else if (ev.type === 'command') {
      addCommandLine(ev);
      const c = commands.find((x) => x.trigger === ev.trigger);
      if (c && ev.result !== 'cooldown' && ev.result !== 'not-allowed') c.uses += 1;
      if (dlg.open && editing === null) renderList();
    } else if (ev.type === 'auth' || ev.type === 'bot-auth') {
      if (ev.type === 'auth') auth = ev;
      else botAuth = ev;
      if (ev.error) showError(ev.error);
      if (dlg.open) refresh().catch(() => renderSend());
    }
  });
})();
