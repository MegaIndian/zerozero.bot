// Ask AI: ask questions about your streams, set up the !ask chat command, and connect
// AI apps over MCP. Self-contained: adds its own button, window and styles, and shows
// viewers' !ask questions and answers in the chat list (and the OBS overlay).
(() => {
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = '/ask.css';
  document.head.append(css);

  const chat = document.getElementById('chat');
  const overlay = new URLSearchParams(location.search).has('overlay');
  const el = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids);
    return n;
  };
  const post = async (path, body = {}) => {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong.');
    return data;
  };

  // ---------- !ask rows in chat ----------
  const rows = new Map();
  function showAsk(ev) {
    if (!chat) return;
    let row = rows.get(ev.id);
    const nearBottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 40;
    if (!row) {
      row = el('div');
      rows.set(ev.id, row);
      chat.querySelector('.empty')?.remove();
      chat.append(row);
      if (rows.size > 200) rows.delete(rows.keys().next().value);
    }
    row.className = `msg ask-row ${ev.status}`;
    row.replaceChildren(
      el('span', { className: 'time', textContent: new Date(ev.time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) }),
      el('span', { className: 'src', textContent: 'AI', title: 'Answered by Ask AI' }),
      el('span', { className: 'user', textContent: ev.user }),
      el('span', { className: 'q', textContent: ` asked: ${ev.question}` }),
      el('span', { className: 'a', textContent: ev.status === 'thinking' ? 'Thinking…' : ev.answer || '' }),
    );
    if (nearBottom || overlay) chat.scrollTop = chat.scrollHeight;
  }
  const events = new EventSource('/events');
  events.onmessage = (e) => {
    try {
      const ev = JSON.parse(e.data);
      if (ev.type === 'ask') showAsk(ev);
    } catch { /* not for us */ }
  };
  if (overlay) return; // the overlay only shows answers, no buttons

  // ---------- the button ----------
  const nav = document.querySelector('nav.nav');
  const openBtn = nav
    ? el('button', { id: 'open-ask', type: 'button', className: 'nav-item' }, el('span', { className: 'ico', textContent: '?' }), 'Ask AI')
    : el('button', { id: 'open-ask', type: 'button', textContent: 'Ask AI' });
  openBtn.querySelector('.ico')?.setAttribute('aria-hidden', 'true');
  if (nav) nav.append(openBtn);
  else document.querySelector('#bar .actions, .actions')?.prepend(openBtn);

  // ---------- the window ----------
  const EXAMPLES = [
    'How many viewers do I have right now?',
    'What was my average viewer count this hour?',
    'What was my peak today, and when?',
    'How did my last stream compare to the one before?',
    'Who chatted the most last stream?',
    'Make a !youtube command with my channel link',
  ];
  const dlg = el('dialog', { id: 'ask-ai', className: 'wide' });
  dlg.innerHTML = `
    <div class="dlg-head"><h2>Ask AI</h2><button type="button" data-close aria-label="Close">✕</button></div>
    <p class="hint">Answers come from the viewer counts and chat this app saves on your computer while it runs.</p>
    <form class="ask-form"><input name="q" maxlength="500" autocomplete="off" placeholder="What was my viewer count at 9 PM?"><button class="primary">Ask</button></form>
    <div class="chips"></div>
    <div class="answer" hidden></div>
    <div class="built" hidden></div>
    <details data-changes>
      <summary>What the AI built</summary>
      <p class="hint">Commands and timed messages the AI made or changed, newest first. They also show in the Commands window.</p>
      <div class="change-list"></div>
    </details>
    <details data-key>
      <summary>Anthropic API key</summary>
      <p class="hint">Ask AI uses Claude with your own key from <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com</a>. It is kept in your computer's password store, never in a file, and this page never sees it again.</p>
      <div class="key-row"><label>API key<input name="key" type="password" autocomplete="off" placeholder="sk-ant-…"></label><button type="button" data-save-key class="primary">Save</button><button type="button" data-remove-key>Remove</button></div>
      <p class="status" data-key-status></p>
    </details>
    <details>
      <summary>!ask in chat</summary>
      <form class="settings">
        <label class="check"><input type="checkbox" name="chatCommand"> Let viewers ask in chat</label>
        <div class="grid">
          <label>Command<input name="command" maxlength="20"></label>
          <label>Who can ask<select name="whoCanAsk"><option value="everyone">Everyone</option><option value="subs">Subs, members, VIPs, mods</option><option value="mods">Mods only</option></select></label>
          <label>Wait per viewer (seconds)<input name="userCooldownSec" type="number" min="0" max="3600"></label>
          <label>Most answers per hour<input name="maxPerHour" type="number" min="1" max="1000"></label>
        </div>
        <label class="check"><input type="checkbox" name="replyInTwitchChat"> Also post answers in Twitch chat</label>
        <p class="status" data-twitch-status></p>
        <label class="check"><input type="checkbox" name="saveChat"> Save chat on this computer (needed for chat questions)</label>
        <label>Who can have it build commands from chat<select name="chatBuilders"><option value="streamer">Only me</option><option value="mods">Me and my mods</option><option value="nobody">Nobody (only in this window)</option></select></label>
        <label class="check"><input type="checkbox" name="mcpCanBuild"> Let AI apps (MCP) build commands too</label>
        <label>Claude model<input name="model" maxlength="80"></label>
        <p class="hint">Answers to YouTube questions show here and on the overlay; posting in YouTube chat isn't supported yet.</p>
        <div class="row"><button class="primary">Save settings</button></div>
        <p class="status" data-settings-status></p>
      </form>
    </details>
    <details>
      <summary>Connect AI apps (MCP)</summary>
      <p class="hint">Let Claude Desktop, Claude Code or any MCP app answer from the same files. While this app runs:</p>
      <pre data-mcp-url></pre>
      <p class="hint">Claude Code:</p>
      <pre data-mcp-claude></pre>
      <p class="hint">Claude Desktop (Settings → Developer → Edit Config), works even when this app is closed:</p>
      <pre data-mcp-desktop></pre>
      <p class="hint">Plain HTTP for scripts: <code>GET /api/stats</code> lists the questions, e.g. <code>/api/stats/get_viewer_stats?from=this%20hour</code>.</p>
    </details>`;
  document.body.append(dlg);
  const $ = (sel) => dlg.querySelector(sel);
  const askForm = $('.ask-form');
  const answer = $('.answer');
  const settingsForm = $('.settings');
  const built = $('.built');

  // A change the AI made, with an Undo button.
  function changeRow(c) {
    const row = el('div', { className: `change${c.undone ? ' undone' : ''}` });
    const text = el('span', { textContent: c.summary });
    row.append(text);
    if (c.by) row.append(el('small', { textContent: ` · ${c.by} · ${new Date(c.time).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` }));
    if (c.undone) {
      row.append(el('small', { className: 'tag', textContent: 'undone' }));
    } else {
      const undo = el('button', { type: 'button', textContent: 'Undo' });
      undo.onclick = async () => {
        undo.disabled = true;
        try {
          await post('/api/ai/undo', { id: c.id });
          row.classList.add('undone');
          undo.replaceWith(el('small', { className: 'tag', textContent: 'undone' }));
          loadChanges();
        } catch (err) {
          undo.disabled = false;
          text.textContent = `${c.summary} (${err.message})`;
        }
      };
      row.append(undo);
    }
    return row;
  }
  async function loadChanges() {
    const { changes } = await (await fetch('/api/ai/changes')).json();
    const list = $('.change-list');
    list.replaceChildren(...(changes.length ? changes.map(changeRow) : [el('p', { className: 'hint', textContent: 'Nothing yet.' })]));
  }

  for (const q of EXAMPLES) {
    const chip = el('button', { type: 'button', className: 'chip', textContent: q });
    chip.onclick = () => { askForm.q.value = q; askForm.requestSubmit(); };
    $('.chips').append(chip);
  }

  let status = null;
  function render(s) {
    status = s;
    $('[data-key-status]').textContent = s.hasKey ? `Key saved (${s.keySource}).` : 'No key yet.';
    $('[data-key-status]').className = `status${s.hasKey ? ' good' : ''}`;
    $('[data-remove-key]').hidden = s.keySource !== 'password store';
    $('details[data-key]').open = !s.hasKey;
    const f = settingsForm;
    for (const k of ['chatCommand', 'replyInTwitchChat', 'saveChat', 'mcpCanBuild']) f[k].checked = !!s.settings[k];
    for (const k of ['command', 'whoCanAsk', 'userCooldownSec', 'maxPerHour', 'model', 'chatBuilders']) f[k].value = s.settings[k];
    const tw = $('[data-twitch-status]');
    tw.textContent = s.twitchReply === 'ready' ? 'Twitch is ready to post answers.' : s.twitchReply;
    tw.className = `status${s.twitchReply === 'ready' ? ' good' : ''}`;
    if (s.mcp) {
      $('[data-mcp-url]').textContent = s.mcp.url;
      $('[data-mcp-claude]').textContent = `claude mcp add --transport http zerozero-bot ${s.mcp.url}`;
      $('[data-mcp-desktop]').textContent = JSON.stringify(
        { mcpServers: { 'zerozero-bot': { command: s.mcp.command, args: s.mcp.args, ...(s.mcp.env ? { env: s.mcp.env } : {}) } } },
        null,
        2,
      );
    }
  }
  const load = async () => render(await (await fetch('/api/ai')).json());

  askForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = askForm.q.value.trim();
    if (!q) return;
    answer.hidden = false;
    if (status && !status.hasKey) {
      answer.className = 'answer error';
      answer.textContent = 'Add your Anthropic API key below first.';
      return;
    }
    built.hidden = true;
    answer.className = 'answer thinking';
    answer.textContent = 'Looking through your stream history…';
    askForm.querySelector('button').disabled = true;
    try {
      const { answer: text, changes } = await post('/api/ai/ask', { question: q });
      answer.className = 'answer';
      answer.textContent = text;
      if (changes?.length) {
        built.replaceChildren(...changes.map((c) => changeRow(c)));
        built.hidden = false;
        loadChanges().catch(() => {});
      }
    } catch (err) {
      answer.className = 'answer error';
      answer.textContent = err.message;
    } finally {
      askForm.querySelector('button').disabled = false;
    }
  });

  $('[data-save-key]').onclick = async () => {
    const input = dlg.querySelector('input[name="key"]');
    try {
      render({ ...status, ...(await post('/api/ai/key', { key: input.value })) });
      input.value = '';
    } catch (err) {
      $('[data-key-status]').textContent = err.message;
      $('[data-key-status]').className = 'status';
    }
  };
  $('[data-remove-key]').onclick = async () => render({ ...status, ...(await post('/api/ai/key/remove')) });

  settingsForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = settingsForm;
    const out = $('[data-settings-status]');
    try {
      render({
        ...status,
        ...(await post('/api/ai/settings', {
          chatCommand: f.chatCommand.checked,
          replyInTwitchChat: f.replyInTwitchChat.checked,
          saveChat: f.saveChat.checked,
          mcpCanBuild: f.mcpCanBuild.checked,
          chatBuilders: f.chatBuilders.value,
          command: f.command.value,
          whoCanAsk: f.whoCanAsk.value,
          userCooldownSec: Number(f.userCooldownSec.value),
          maxPerHour: Number(f.maxPerHour.value),
          model: f.model.value,
        })),
      });
      out.textContent = 'Saved.';
      out.className = 'status good';
    } catch (err) {
      out.textContent = err.message;
      out.className = 'status';
    }
  });

  $('[data-close]').onclick = () => dlg.close();
  openBtn.onclick = () => {
    load().catch(() => {});
    loadChanges().catch(() => {});
    dlg.showModal();
    askForm.q.focus();
  };
})();
