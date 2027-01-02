// Commands window: make chat commands like !link, counters like !deaths and timed messages,
// and see each time one runs.
// Builds its own button and window, so the page layout only needs this script.
(() => {
  const overlay = onStream; // app.js: the overlay or the see-through link
  const chat = document.getElementById('chat');

  // ---------- command lines in the chat list ----------
  const RESULT_TEXT = {
    sent: 'answered',
    cooldown: 'skipped',
    'not-allowed': 'skipped',
    'not-connected': 'not posted',
    'app-only': 'shown here only',
    error: 'failed',
    counted: 'counted',
  };
  function addCommandLine(ev) {
    if (!chat) return;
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
    // A counter's line also says what the number is now, posted or not.
    if (ev.detail && (ev.result !== 'sent' || ev.source === 'counter')) {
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
    followIncoming();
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
      <button type="button" role="tab" data-tab="counters">Counters</button>
      <button type="button" role="tab" data-tab="timers">Timed messages</button>
    </div>

    <section id="ctr-list-view" hidden>
      <p class="hint">A number chat can change, like deaths or wins. Viewers type <code>!deaths</code> to see it and <code>!deaths add 3</code> or <code>!deaths remove 1</code> to change it. You and your mods can also type <code>!deaths set 340</code> to correct the total and <code>!deaths new</code> to start this stream at 0.</p>
      <div id="ctr-list" class="cmd-list"></div>
      <div class="row"><button type="button" class="primary" id="ctr-new">+ New counter</button></div>
    </section>

    <form id="ctr-form" hidden>
      <div class="tmr-grid">
        <label>Name <input name="name" placeholder="deaths" maxlength="30" autocomplete="off" required></label>
        <label>What viewers type <input name="trigger" placeholder="!deaths" autocomplete="off"></label>
        <label>Also answers to <input name="aliases" placeholder="!death" autocomplete="off"></label>
        <span></span>
        <label>Total <input name="total" type="number" min="0" max="999999999" step="1" value="0" required></label>
        <label>This stream <input name="stream" type="number" min="0" max="999999999" step="1" value="0" required></label>
      </div>
      <p class="hint" id="ctr-fillins"></p>
      <fieldset class="cmd-platforms" data-roles="changeRoles"><legend>Who can change it (you always can)</legend></fieldset>
      <fieldset class="cmd-platforms" data-roles="viewRoles"><legend>Who can check it</legend></fieldset>
      <label><input type="checkbox" name="viewerAdds"> Let anyone who can check it add a positive number (e.g. !death 3). People with change permission can also subtract with !death -3.</label>
      <div class="tmr-grid">
        <label>Seconds between changes (0 = no wait) <input name="waitSeconds" type="number" min="0" max="3600" step="1" value="10" required></label>
        <label>Most per change <input name="maxStep" type="number" min="1" max="1000" step="1" value="10" required></label>
      </div>
      <p class="hint">The wait is for mods too, so two people don't count the same death. You never wait.</p>
      <label>Bot's reply after a change <input name="changedReply" maxlength="500" autocomplete="off"></label>
      <label>Bot's reply to someone checking <input name="checkedReply" maxlength="500" autocomplete="off"></label>
      <label>Seconds between answers to someone checking (mods and you don't wait) <input name="checkWaitSeconds" type="number" min="0" max="3600" step="1" value="5" required></label>
      <p class="hint">Leave a reply empty and the bot says nothing.</p>
      <label>Show it in an OBS text source <select name="obsSource"></select></label>
      <p class="hint" id="ctr-obs-hint"></p>
      <label id="ctr-obs-text">Text in OBS <input name="obsText" maxlength="500" autocomplete="off"></label>
      <div class="row">
        <button type="button" id="ctr-cancel">Cancel</button>
        <button class="primary">Save counter</button>
      </div>
    </form>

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
  let counters = null; // null while counters are switched off in this profile
  let editingCounter = null; // the counter as it was when the form opened, or {} for a new one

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
      if (botAuth.userCode) codeLine(botAuth, '/api/twitch/bot/cancel', 'Bot account');
      else line('Bot approval pending. ', btn('Cancel', () => post('/api/twitch/bot/cancel')));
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
      line('Main account approval pending. ', btn('Twitch permissions', () => window.openTwitchAccess?.()));
    } else if (!send.bot && !send.mainCanSend) {
      line(
        send.signedIn ? 'Or reconnect your main account once so it may post: ' : 'Or reply from your main account: ',
        btn(send.signedIn ? 'Reconnect Twitch' : 'Connect Twitch', () => window.openTwitchAccess?.()),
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
    const ctrForm = tab === 'counters' && editingCounter !== null;
    dlg.querySelector('[data-tab="counters"]').hidden = !counters;
    $('ctr-form').hidden = !ctrForm;
    $('ctr-list-view').hidden = tab !== 'counters' || ctrForm;
    form.hidden = !cmdForm;
    $('cmd-list-view').hidden = tab !== 'commands' || cmdForm;
    $('tmr-form').hidden = !tmrForm;
    $('tmr-list-view').hidden = tab !== 'timers' || tmrForm;
    if (tab === 'commands' && !cmdForm) renderList();
    if (tab === 'timers' && !tmrForm) renderTimers();
    if (tab === 'counters' && !ctrForm) renderCounters();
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
    editingCounter = null;
    armed = null;
    armedDelete = null;
  });

  const shortcut = $('open-counters');
  if (shortcut && !new URLSearchParams(location.search).has('chat') && !new URLSearchParams(location.search).has('popout')) {
    shortcut.hidden = false;
    shortcut.addEventListener('click', () => openEditor('counters'));
  }
  openBtn.addEventListener('click', () => openEditor('commands'));
  async function openEditor(target) {
    if (dlg.open) {
      dlg.querySelector('[data-tab="' + target + '"]').click();
      return;
    }
    if (target === 'counters' || tab === 'counters') tab = target;
    showError(auth.error || botAuth.error || '');
    editing = null;
    editingTimer = null;
    editingCounter = null;
    dlg.showModal();
    await refresh().catch((e) => showError(e.message));
    await refreshTimers().catch((e) => showError(e.message));
    await refreshCounters().catch((e) => showError(e.message));
  }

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

  // ---------- counters ----------
  const cform = $('ctr-form');
  const ROLE_BOXES = [
    ['anyone', 'Anyone'],
    ['subs', 'Subs'],
    ['vips', 'VIPs'],
    ['members', 'Members (YouTube)'],
    ['mods', 'Mods'],
  ];
  const ROLE_SHORT = { anyone: 'anyone', subs: 'subs', vips: 'VIPs', members: 'members', mods: 'mods' };
  const TEXTS = ['changedReply', 'checkedReply', 'obsText'];
  let obs = { status: 'off', textSources: [] };
  let armed = null; // the counter whose Delete was clicked once
  const openChanges = new Set(); // counters whose recent changes are unfolded

  const node = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids);
    return n;
  };

  async function refreshCounters() {
    const res = await fetch('/api/counters');
    const data = res.ok ? await res.json() : null;
    counters = data?.counters ?? null;
    if (data) obs = data.obs;
    if (!counters && tab === 'counters') tab = 'commands';
    render();
  }

  async function counterAction(path, body) {
    showError('');
    try {
      counters = (await post(`/api/counters/${path}`, body)).counters;
      render();
    } catch (e) {
      showError(e.message);
    }
  }

  function changeRow(c, ch) {
    const signed = (n) => (n < 0 ? `−${-n}` : `+${n}`);
    const stopped = ch.total === ch.amount ? '' : ` (total ${signed(ch.total)})`; // it stopped at 0
    const what = ch.what === 'add' ? signed(ch.amount) + stopped : `${ch.what === 'total' ? 'total' : 'this stream'} set to ${ch.amount}`;
    const where = ch.platform === 'twitch' ? ' on Twitch' : ch.platform === 'youtube' ? ' on YouTube' : ' in the app';
    const row = node('li', { className: ch.undone ? 'undone' : '' },
      node('b', { textContent: what }),
      node('span', { textContent: ` ${ch.by}${where}, ${new Date(ch.time).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` }));
    if (ch.undone) row.append(node('em', { textContent: ' undone' }));
    else row.append(node('button', { type: 'button', textContent: 'Undo', onclick: () => counterAction('undo', { id: c.id, change: ch.id }) }));
    return row;
  }

  function renderCounters() {
    const list = $('ctr-list');
    const button = (label, text, onclick, className = '') => {
      const b = node('button', { type: 'button', textContent: text, onclick, className });
      b.setAttribute('aria-label', label);
      return b;
    };
    const deleteButton = (c) =>
      armed === c.id
        ? node('button', { type: 'button', className: 'danger', textContent: 'Sure?', onclick: () => { armed = null; counterAction('delete', { id: c.id }); } })
        : node('button', { type: 'button', textContent: 'Delete', onclick: () => { armed = c.id; renderCounters(); } });

    if (!counters?.length) {
      list.replaceChildren(node('p', { className: 'hint', textContent: 'No counters yet. Make one, like deaths, and start it at any number.' }));
      return;
    }
    const top = list.scrollTop;
    list.replaceChildren(...counters.map((c) => {
      const toggle = node('input', { type: 'checkbox', checked: c.enabled, title: c.enabled ? 'On' : 'Off', onchange: () => counterAction('save', { id: c.id, enabled: toggle.checked }) });
      toggle.setAttribute('aria-label', `${c.name} on`);
      const who = c.changeRoles.map((r) => ROLE_SHORT[r]).join(', ');
      const rules = [
        who ? `${who}${who === 'anyone' ? '' : ' and you'} can change it` : 'only you can change it',
        c.waitSeconds ? `every ${c.waitSeconds} s` : 'no wait',
        `up to ${c.maxStep}`,
        c.obsSource ? `shown in OBS: ${c.obsSource}` : '',
      ].filter(Boolean).join(' · ');
      const changes = node('details', { className: 'ctr-changes', open: openChanges.has(c.id) },
        node('summary', { textContent: 'Recent changes' }),
        c.changes.length ? node('ul', {}, ...c.changes.map((ch) => changeRow(c, ch))) : node('p', { className: 'hint', textContent: 'None yet.' }));
      changes.ontoggle = () => (changes.open ? openChanges.add(c.id) : openChanges.delete(c.id));
      // Possible when the command was made while counters were off: the command then always answers.
      const taken = [c.trigger, ...c.aliases].filter((w) => commands.some((x) => x.enabled && [x.trigger, ...x.aliases].includes(w)));
      const clash = taken.length ? [node('p', { className: 'ctr-clash', textContent: `${taken.join(' and ')} is also a chat command, so typing it does not reach this counter. Change one of the two.` })] : [];
      return node('div', { className: `ctr-row${c.enabled ? '' : ' off'}` },
        node('div', { className: 'ctr-top' },
          toggle,
          node('div', { className: 'cmd-main' }, node('b', { textContent: [c.trigger, ...c.aliases].join('  ') }), node('span', { className: 'cmd-text', textContent: rules, title: rules })),
          button(`Take 1 off ${c.name}`, '−1', () => counterAction('bump', { id: c.id, by: -1 })),
          node('span', { className: 'ctr-num' }, node('b', { textContent: c.stream }), node('small', { textContent: 'this stream' })),
          node('span', { className: 'ctr-num' }, node('b', { textContent: c.total }), node('small', { textContent: 'total' })),
          button(`Add 1 to ${c.name}`, '+1', () => counterAction('bump', { id: c.id, by: 1 }), 'primary')),
        ...clash,
        changes,
        node('div', { className: 'ctr-actions' },
          node('button', { type: 'button', textContent: 'New stream', title: 'Starts this stream at 0. The total stays.', onclick: () => counterAction('new-stream', { id: c.id }) }),
          node('button', { type: 'button', textContent: 'Edit', onclick: () => openCounterForm(c) }),
          deleteButton(c)));
    }));
    list.scrollTop = top;
  }

  for (const set of cform.querySelectorAll('[data-roles]')) {
    for (const [role, label] of ROLE_BOXES) {
      set.append(node('label', { className: 'inline' }, node('input', { type: 'checkbox', value: role }), ` ${label}`));
    }
    set.addEventListener('change', () => syncRoles(set));
  }
  const boxes = (set) => [...set.querySelectorAll('input')];
  /** Anyone covers everybody, so the other boxes rest while it is ticked. */
  function syncRoles(set) {
    const anyone = boxes(set)[0].checked;
    for (const b of boxes(set).slice(1)) b.disabled = anyone;
  }

  function renderObsPicker() {
    const pick = cform.obsSource;
    const now = pick.value || editingCounter?.obsSource || '';
    const connected = obs.status === 'connected';
    const names = [...new Set([...(obs.textSources ?? []), ...(now ? [now] : [])])];
    pick.replaceChildren(node('option', { value: '', textContent: 'No' }), ...names.map((n) =>
      node('option', { value: n, textContent: connected && !obs.textSources.includes(n) ? `${n} (not in OBS now)` : n })));
    pick.value = now;
    $('ctr-obs-hint').textContent = connected
      ? obs.textSources.length
        ? 'Only the words in it change; its font, colour and place stay as you made them. In OBS, "Read from file" must be off for it.'
        : 'OBS has no text sources yet. Add one in OBS: + under Sources, then Text.'
      : 'Connect OBS first (OBS in the sidebar) to see your text sources here. If OBS is closed, counting goes on and the text catches up when it opens.';
    $('ctr-obs-text').hidden = !now;
  }

  const defaultTexts = (name) => {
    const label = name[0].toUpperCase() + name.slice(1).replaceAll('_', ' ');
    return {
      changedReply: `${label}: {${name}_stream} this stream, {${name}} total`,
      checkedReply: `{${name}_stream} this stream, {${name}} total`,
      obsText: `${label}: {${name}}`,
    };
  };
  /** The name fills in the rest of a new counter until you type something else there. */
  let shownDefaults = {};
  function nameTyped() {
    const name = cform.name.value.trim().toLowerCase() || 'deaths';
    $('ctr-fillins').textContent = `Put {${name}} (total) and {${name}_stream} (this stream) in command replies, timed messages and on-stream text.${
      editingCounter?.id && name !== editingCounter.name ? ` Anything you already wrote with {${editingCounter.name}} elsewhere needs the new name.` : ''}`;
    cform.trigger.placeholder = `!${name}`;
    if (editingCounter?.id) return;
    const next = defaultTexts(name);
    for (const f of TEXTS) if (cform[f].value === (shownDefaults[f] ?? '')) cform[f].value = next[f];
    shownDefaults = next;
  }

  function openCounterForm(c) {
    editingCounter = c ?? {};
    showError('');
    cform.reset();
    const d = { changeRoles: ['subs', 'vips', 'members', 'mods'], viewRoles: ['anyone'], total: 0, stream: 0, waitSeconds: 10, maxStep: 10, checkWaitSeconds: 5, ...c };
    cform.name.value = c?.name ?? '';
    cform.viewerAdds.checked = !!c?.viewerAdds;
    cform.trigger.value = c?.trigger ?? '';
    cform.aliases.value = (c?.aliases ?? []).join(' ');
    for (const f of ['total', 'stream', 'waitSeconds', 'maxStep', 'checkWaitSeconds']) cform[f].value = d[f];
    for (const f of TEXTS) cform[f].value = c?.[f] ?? '';
    for (const set of cform.querySelectorAll('[data-roles]')) {
      for (const b of boxes(set)) b.checked = d[set.dataset.roles].includes(b.value);
      syncRoles(set);
    }
    shownDefaults = {};
    cform.obsSource.replaceChildren();
    nameTyped();
    renderObsPicker();
    render();
    cform.name.focus();
  }

  cform.name.addEventListener('input', nameTyped);
  cform.obsSource.addEventListener('change', () => {
    if (!cform.obsSource.value && editingCounter) editingCounter = { ...editingCounter, obsSource: '' };
    renderObsPicker();
  });
  cform.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = {
      id: editingCounter.id,
      name: cform.name.value,
      viewerAdds: cform.viewerAdds.checked,
      trigger: cform.trigger.value || cform.name.value,
      aliases: cform.aliases.value,
      obsSource: cform.obsSource.value,
      waitSeconds: Number(cform.waitSeconds.value),
      maxStep: Number(cform.maxStep.value),
      checkWaitSeconds: Number(cform.checkWaitSeconds.value),
    };
    for (const f of TEXTS) body[f] = cform[f].value;
    for (const set of cform.querySelectorAll('[data-roles]')) body[set.dataset.roles] = boxes(set).filter((b) => b.checked).map((b) => b.value);
    // Chat may have moved the numbers while this form was open: send them only if you typed new ones.
    for (const f of ['total', 'stream']) if (cform[f].value !== String(editingCounter[f] ?? '')) body[f] = cform[f].value;
    showError('');
    try {
      counters = (await post('/api/counters/save', body)).counters;
      editingCounter = null;
      render();
    } catch (err) {
      showError(err.message);
    }
  });
  $('ctr-cancel').onclick = () => {
    editingCounter = null;
    showError('');
    render();
  };
  $('ctr-new').onclick = () => openCounterForm(null);

  for (const b of dlg.querySelectorAll('.cmd-tabs button')) {
    b.onclick = () => {
      tab = b.dataset.tab;
      showError('');
      if (tab === 'timers') refreshTimers().catch((e) => showError(e.message));
      else if (tab === 'counters') refresh().then(refreshCounters).catch((e) => showError(e.message));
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
    } else if (ev.type === 'command' && ev.source === 'counter') {
      addCommandLine(ev);
    } else if (ev.type === 'counters') {
      if (counters) counters = ev.counters;
      if (dlg.open && tab === 'counters' && editingCounter === null) renderCounters();
    } else if (ev.type === 'obs') {
      obs = ev;
      if (dlg.open && tab === 'counters' && editingCounter !== null) renderObsPicker();
    } else if (ev.type === 'profile') {
      if (dlg.open) refreshCounters().catch(() => {});
    } else if (ev.type === 'command') {
      addCommandLine(ev);
      const c = commands.find((x) => x.trigger === ev.trigger);
      if (c && ev.result !== 'cooldown' && ev.result !== 'not-allowed') c.uses += 1;
      if (dlg.open && editing === null) renderList();
    } else if (ev.type === 'auth' || ev.type === 'bot-auth') {
      if (ev.type === 'auth') auth = ev;
      else if (ev.status !== 'pending' || !botAuth.userCode) botAuth = ev;
      if (ev.error) showError(ev.error);
      if (dlg.open) refresh().catch(() => renderSend());
    }
  });
})();
