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
    if (!row) {
      row = el('div');
      rows.set(ev.id, row);
      chat.querySelector('.empty')?.remove();
      chat.append(row);
      if (rows.size > 200) rows.delete(rows.keys().next().value);
    }
    row.className = `msg ask-row ${ev.status}`;
    row.replaceChildren(
      el('span', { className: 'head' },
        el('span', { className: 'time', textContent: new Date(ev.time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) }),
        el('span', { className: 'src', textContent: 'AI', title: 'Answered by Ask AI' }),
        el('span', { className: 'user', textContent: ev.user, title: ev.user })),
      el('span', { className: 'q', textContent: ` asked: ${ev.question}` }),
      el('span', { className: 'a', textContent: ev.status === 'thinking' ? 'Thinking…' : ev.answer || '' }),
    );
    followIncoming();
  }
  // Uses app.js's event stream: a second EventSource per page uses up the browser's
  // 6 connections per host with three windows open, and then every request hangs.
  window.addEventListener('zzb-event', (e) => {
    if (e.detail?.type === 'ask') showAsk(e.detail);
  });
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
    <details data-speech hidden>
      <summary>Search live transcripts</summary>
      <p class="hint" data-coverage></p>
      <form class="speech-form"><input name="question" required maxlength="500" placeholder="How many times did Zero say 'hello'?"><button>Search</button></form>
      <p data-speech-result></p>
    </details>
    <div class="chips"></div>
    <div class="answer" hidden></div>
    <div class="built" hidden></div>
    <details data-changes>
      <summary>What the AI built</summary>
      <p class="hint">Commands and timed messages the AI made or changed, newest first. They also show in the Commands window.</p>
      <div class="change-list"></div>
    </details>
    <details data-key>
      <summary>AI model</summary>
      <form class="provider">
        <div class="choice">
          <label class="check" data-codex hidden><input type="radio" name="provider" value="codex"> ChatGPT through Codex</label>
          <label class="check"><input type="radio" name="provider" value="anthropic"> Claude (your Anthropic API key)</label>
          <label class="check"><input type="radio" name="provider" value="local"> Model server (Ollama, LM Studio or compatible)</label>
        </div>
        <div data-for="codex" hidden>
          <p class="hint">Requires Codex CLI. Sign in once per profile, then choose Use this model. Your computer's password store keeps you signed in after restarts. Sign out here to remove this profile's sign-in. Your ChatGPT limits apply. This overrides the Predictions model too. Questions, requested stats, relevant speech and enabled prediction context go to OpenAI. Chat cannot build with Codex.</p>
          <button type="button" data-auth="login">Sign in with ChatGPT</button>
          <button type="button" data-auth="status">Check sign-in</button>
          <button type="button" data-auth="logout">Sign out</button>
          <a data-login hidden target="_blank" rel="noopener noreferrer">Continue sign-in in your browser</a>
          <p data-auth-status role="status"></p>
        </div>
        <div data-for="anthropic">
          <p class="hint">Uses Claude with your own key from <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com</a>. It is kept in your computer's password store, never in a file, and this page never sees it again.</p>
          <div class="key-row"><label>API key<input name="key" type="password" autocomplete="off" placeholder="sk-ant-…"></label><button type="button" data-save-key class="primary">Save key</button><button type="button" data-remove-key>Remove</button></div>
          <p class="status" data-key-status></p>
          <label>Claude model<input name="model" maxlength="80"></label>
        </div>
        <div data-for="local">
          <p class="hint">Choose a model with tool support. Use a loopback address to keep requests on this computer. Only connect to servers you trust.</p>
          <p data-server-warning role="status" hidden></p>
          <div class="grid">
            <label>App<select name="preset"><option value="ollama">Ollama</option><option value="lmstudio">LM Studio</option><option value="llamacpp">llama.cpp server</option><option value="jan">Jan</option><option value="other">Other (OpenAI-style)</option></select></label>
            <label class="wide-cell">Server address<input name="localUrl" maxlength="300" placeholder="http://127.0.0.1:11434/v1"></label>
          </div>
          <div class="key-row"><label>Model<input name="localModel" maxlength="160" list="ask-local-models" autocomplete="off" placeholder="qwen3:8b"></label><button type="button" data-find-models>Find models</button></div>
          <datalist id="ask-local-models"></datalist>
          <p class="status" data-local-status></p>
        </div>
        <div class="row"><button class="primary">Use this model</button></div>
        <p class="status" data-provider-status></p>
      </form>
    </details>
    <details>
      <summary>Chat commands, transcripts and MCP permissions</summary>
      <form class="settings">
        <fieldset data-questions hidden><legend>Live Twitch transcripts</legend>
          <p class="hint">Connect as the channel owner. In Voice, turn on your microphone and Save what I say. That also saves offline speech locally. Only new live speech can be searched here. Use Voice to set retention or delete recordings.</p>
          <label class="check"><input type="checkbox" name="indexSpeech"> Include new live speech in transcript searches</label>
          <label class="check"><input type="checkbox" name="publicQuestions"> Let !? and !question post transcript excerpts and counts publicly on Twitch</label>
          <p class="hint">Public replies also require posting below. Both commands share the audience and rate limits with !ask. Counts run locally. Other searches send up to 12 excerpts to ChatGPT. Anyone on the mic may be quoted.</p>
        </fieldset>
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
        <fieldset>
          <legend>Approved speech</legend>
          <p class="hint" data-speech-status></p>
          <label class="check"><input type="checkbox" name="appSpeech"> Search approved speech in Ask AI</label>
          <label class="check"><input type="checkbox" name="viewerSpeech"> Let viewers search approved speech with !ask</label>
          <p class="hint">Only approve times you checked against a public broadcast on this channel. Leave out breaks, muted speech and private audio. Older recordings have no channel tags. Matches go to your selected AI provider and viewer answers can appear in public.</p>
          <label>Channel<select data-speech-channel></select></label>
          <div class="grid">
            <label>Public from (local time)<input type="datetime-local" step="1" data-speech-start></label>
            <label>Until (local time)<input type="datetime-local" step="1" data-speech-end></label>
          </div>
          <button type="button" data-add-speech>Add public range</button>
          <label>Approved ranges in UTC (remove a line to revoke it, then save)
            <textarea name="speechRanges" rows="4" maxlength="8192" spellcheck="false" placeholder="twitch example 2026-01-01T18:00:00Z 2026-01-01T19:00:00Z"></textarea>
          </label>
          <p class="hint">Save settings below. Try "What did you say about the final boss?" or "speech: final boss".</p>
        </fieldset>
        <label>Who can have it build commands from chat<select name="chatBuilders"><option value="streamer">Only me</option><option value="mods">Me and my mods</option><option value="nobody">Nobody (only in this window)</option></select></label>
        <p class="hint">Chat questions cannot control OBS. MCP apps can read stream statistics and saved chat by default.</p>
        <label class="check"><input type="checkbox" name="mcpCanBuild"> Let local MCP clients build commands, timers, overlays and automation drafts, and read counters. The local CLI can also manage commands and read counters.</label>
        <label class="check"><input type="checkbox" name="mcpCanControlObs"> Also let MCP clients control OBS scenes, sources and mute</label>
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
      <p class="hint">Local models: LM Studio (Program → Install → Edit mcp.json), Jan, Msty, Open WebUI or any MCP app that runs a model on your own computer, using the address above:</p>
      <pre data-mcp-local></pre>
      <p class="hint">Or with the same command as Claude Desktop, for apps that start MCP servers themselves (works when this app is closed).</p>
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

  const providerForm = $('.provider');
  let presets = {};
  const presetFor = (url) => Object.keys(presets).find((k) => presets[k] === url) ?? 'other';
  function endpoint() {
    const raw = providerForm.localUrl.value.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
    const parsed = new URL(raw);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password ||
        parsed.href.includes('?') || parsed.href.includes('#'))
      throw new Error('Enter an HTTP or HTTPS address without credentials, a query or a fragment.');
    const url = parsed.href.replace(/\/+$/, '');
    const remote = !['localhost','127.0.0.1','[::1]'].includes(parsed.hostname);
    const warning = remote ? 'Remote server ' + parsed.origin + '. ' +
      (parsed.protocol === 'http:' ? 'This HTTP connection is unencrypted. ' : '') +
      'The server can receive chat, questions, stream history, tool results and prediction transcripts.' : '';
    return {url, remote, warning};
  }
  function warnRemote() {
    const p = $('[data-server-warning]');
    try { p.textContent = endpoint().warning; } catch { p.textContent = ''; }
    p.hidden = !p.textContent;
  }
  function approveServer(discover) {
    const {url, remote, warning} = endpoint();
    if (!remote) return {url, approvedRemoteUrl:''};
    const action = discover ? 'Contact this address once to list models?' : 'Allow this profile to send requests to this address until you change it?';
    if (!window.confirm(warning + '\n\n' + url + '\n\n' + action)) throw new Error('Remote connection cancelled.');
    return {url, approvedRemoteUrl:url};
  }
  function syncMcp() {
    const obs = settingsForm.mcpCanControlObs;
    obs.disabled = !settingsForm.mcpCanBuild.checked;
    if (obs.disabled) obs.checked = false;
  }
  settingsForm.mcpCanBuild.onchange = syncMcp;
  function showProvider() {
    const p = providerForm.provider.value;
    for (const d of providerForm.querySelectorAll('[data-for]')) d.hidden = d.dataset.for !== p;
  }
  for (const r of providerForm.provider) r.onchange = showProvider;
  providerForm.preset.onchange = () => {
    const url = presets[providerForm.preset.value];
    if (url) providerForm.localUrl.value = url;
    warnRemote();
    if (url) findModels();
  };
  providerForm.localUrl.oninput = () => { warnRemote(); providerForm.preset.value = presetFor(providerForm.localUrl.value.trim()); };

  async function findModels() {
    const out = $('[data-local-status]');
    out.textContent = 'Looking for models…';
    out.className = 'status';
    try {
      const { models } = await post('/api/ai/local-models', approveServer(true));
      $('#ask-local-models').replaceChildren(...models.map((m) => el('option', { value: m })));
      if (!models.length) {
        out.textContent = 'The server is running but has no models. In Ollama: ollama pull qwen3:8b';
        return;
      }
      if (!providerForm.localModel.value) providerForm.localModel.value = models[0];
      out.textContent = `Found ${models.length} model${models.length === 1 ? '' : 's'}: ${models.slice(0, 6).join(', ')}${models.length > 6 ? '…' : ''}`;
      out.className = 'status good';
    } catch (err) {
      out.textContent = err.message;
    }
  }
  $('[data-find-models]').onclick = findModels;

  let status = null;
  function render(s) {
    status = s;
    presets = s.localPresets ?? presets;
    $('[data-key-status]').textContent = s.hasKey ? `Key saved (${s.keySource}).` : 'No key yet.';
    $('[data-key-status]').className = `status${s.hasKey ? ' good' : ''}`;
    $('[data-remove-key]').hidden = s.keySource !== 'password store';
    $('details[data-key]').open = !s.ready;
    const pf = providerForm;
    $('[data-codex]').hidden = !s.codexEnabled && s.settings.provider !== 'codex';
    $('[data-auth-status]').textContent = s.codexReady ? 'Signed in with ChatGPT for this profile.'
      : s.codexProblem || (s.codexChecked ? 'Signed out for this profile.' : 'Click Check sign-in to check this profile.');
    $('[data-questions]').hidden = $('[data-speech]').hidden = !s.questionsEnabled;
    $('[data-coverage]').textContent = (s.speechChannel ? 'Saved speech for ' + s.speechChannel + ' may be partial. Speakers are unknown. ' : '') + s.recording;
    pf.provider.value = s.settings.provider;
    pf.model.value = s.settings.model;
    pf.localUrl.value = s.settings.localUrl;
    pf.localModel.value = s.settings.localModel;
    pf.preset.value = presetFor(s.settings.localUrl);
    warnRemote();
    showProvider();
    const f = settingsForm;
    const channels = $('[data-speech-channel]');
    channels.replaceChildren();
    for (const platform of ['twitch', 'youtube']) {
      const name = s.speechChannels?.[platform];
      if (name) channels.add(new Option(platform + ' ' + name));
    }
    $('[data-add-speech]').disabled = !channels.length;
    $('[data-speech-status]').textContent = !s.speechEnabled ? 'Turn on Ask AI about approved speech in your profile first.' :
      !channels.length ? 'Set a Twitch channel or YouTube channel handle or ID first.' : '';
    f.speechRanges.value = s.settings.speechRanges || '';
    for (const k of ['indexSpeech', 'publicQuestions', 'appSpeech', 'viewerSpeech', 'chatCommand', 'replyInTwitchChat', 'saveChat', 'mcpCanBuild', 'mcpCanControlObs']) f[k].checked = !!s.settings[k];
    syncMcp();
    for (const k of ['command', 'whoCanAsk', 'userCooldownSec', 'maxPerHour', 'chatBuilders']) f[k].value = s.settings[k];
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
      $('[data-mcp-local]').textContent = JSON.stringify({ mcpServers: { 'zerozero-bot': { url: s.mcp.url } } }, null, 2);
    }
  }
  const load = async () => render(await (await fetch('/api/ai')).json());

  for (const button of dlg.querySelectorAll('[data-auth]')) button.onclick = async () => {
    const link = $('[data-login]');
    const buttons = dlg.querySelectorAll('[data-auth]');
    for (const b of buttons) b.disabled = true;
    if (button.dataset.auth !== 'status') {
      link.hidden = true;
      link.removeAttribute('href');
    }
    $('[data-auth-status]').textContent = button.dataset.auth === 'login' ? 'Opening ChatGPT sign-in…' : 'Checking sign-in…';
    try {
      const { authUrl, opened, ...state } = await post('/api/ai/codex', { action: button.dataset.auth });
      render({ ...status, ...state });
      providerForm.provider.value = 'codex';
      showProvider();
      $('details[data-key]').open = true;
      if (state.codexReady) {
        link.hidden = true;
        link.removeAttribute('href');
      } else if (authUrl) {
        $('[data-auth-status]').textContent = opened
          ? 'Finish in your browser, then click Check sign-in. If needed, open the link above.'
          : 'Could not open your browser. Use the link above, then click Check sign-in.';
        link.href = authUrl;
        link.hidden = false;
      } else if (!link.hidden && !state.codexProblem) {
        $('[data-auth-status]').textContent = 'Still signed out. Finish in your browser or start sign-in again.';
      }
    } catch (err) { $('[data-auth-status]').textContent = err.message; }
    finally { for (const b of buttons) b.disabled = false; }
  };
  $('.speech-form').onsubmit = async e => {
    e.preventDefault();
    const out = $('[data-speech-result]');
    out.textContent = 'Searching…';
    try { out.textContent = (await post('/api/ai/transcript', { question: e.target.question.value })).answer; }
    catch (err) { out.textContent = err.message; }
  };

  askForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = askForm.q.value.trim();
    if (!q) return;
    answer.hidden = false;
    if (status && !status.ready) {
      answer.className = 'answer error';
      answer.textContent = status.settings.provider === 'codex' ? 'Sign in with ChatGPT under AI model.' : status.settings.provider === 'local' ? 'Choose a model and confirm its server under AI model first.' : 'Add your Anthropic API key under AI model first.';
      $('details[data-key]').open = true;
      return;
    }
    built.hidden = true;
    answer.className = 'answer thinking';
    answer.textContent = status?.settings.provider === 'local'
      ? 'Looking through your stream history with ' + status.settings.localUrl + '…'
      : 'Looking through your stream history…';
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

  providerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pf = providerForm;
    const out = $('[data-provider-status]');
    try {
      const endpoint = pf.provider.value === 'local' ? approveServer(false) : null;
      render({
        ...status,
        ...(await post('/api/ai/settings', {
          provider: pf.provider.value,
          model: pf.model.value,
          ...(endpoint ? {localUrl:endpoint.url, approvedRemoteUrl:endpoint.approvedRemoteUrl, localModel:pf.localModel.value} : {}),
        })),
      });
      const s = status.settings;
      out.textContent = s.provider === 'codex'
        ? (status.ready ? 'Saved. Ask AI and Predictions use ChatGPT through Codex.' : 'Saved. Check your ChatGPT sign-in before using Codex.') : s.provider === 'local'
        ? (s.localModel ? `Ask AI and !ask now use ${s.localModel} on ${s.localUrl}.` : 'Saved, but pick a model first.')
        : `Ask AI and !ask now use ${s.model}.`;
      out.className = `status${status.ready ? ' good' : ''}`;
    } catch (err) {
      out.textContent = err.message;
      out.className = 'status';
    }
  });

  $('[data-add-speech]').onclick = () => {
    const start = new Date($('[data-speech-start]').value);
    const end = new Date($('[data-speech-end]').value);
    const out = $('[data-settings-status]');
    if (!(start < end && end <= Date.now() && end - start <= 86400000)) {
      out.textContent = 'Choose up to 24 hours ending in the past.';
      out.className = 'status';
      return;
    }
    const utc = d => d.toISOString().replace('.000Z', 'Z');
    const row = [$('[data-speech-channel]').value, utc(start), utc(end)].join(' ');
    const box = settingsForm.speechRanges;
    box.value = [box.value.trim(), row].filter(Boolean).join('\n');
    out.textContent = 'Review the ranges and save settings.';
  };

  settingsForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = settingsForm;
    const out = $('[data-settings-status]');
    try {
      render({
        ...status,
        ...(await post('/api/ai/settings', {
          indexSpeech: f.indexSpeech.checked,
          publicQuestions: f.publicQuestions.checked,
          appSpeech: f.appSpeech.checked,
          viewerSpeech: f.viewerSpeech.checked,
          speechProfile: status.speechChannels.profile,
          speechRanges: f.speechRanges.value.trim(),
          chatCommand: f.chatCommand.checked,
          replyInTwitchChat: f.replyInTwitchChat.checked,
          saveChat: f.saveChat.checked,
          mcpCanBuild: f.mcpCanBuild.checked,
          mcpCanControlObs: f.mcpCanControlObs.checked,
          chatBuilders: f.chatBuilders.value,
          command: f.command.value,
          whoCanAsk: f.whoCanAsk.value,
          userCooldownSec: Number(f.userCooldownSec.value),
          maxPerHour: Number(f.maxPerHour.value),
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
