// Keep private notes, usernames, message IDs and chat commands out of drafts.
// Catch-up submits just the text selected below and keeps source links local.
(() => {
  const params = new URLSearchParams(location.search);
  if (['chat','popout','overlay'].some(key => params.has(key))) return;
  const get = id => document.getElementById(id);
  const launch = get('open-chat-creator');
  if (!launch) return;
  const chat = get('chat');
  const dialog = document.createElement('dialog');
  dialog.id = 'chat-creator';
  dialog.setAttribute('aria-labelledby', 'creator-title');
  dialog.innerHTML = '<div class="dlg-head"><h2 id="creator-title">AI studio</h2><button id="creator-close">Close</button></div>' +
    '<div class="row"><button id="creator-build">Build an automation</button><button id="creator-catch">Catch up on chat</button></div>' +
    '<section id="creator-form"><label>What should happen?<textarea id="creator-request" maxlength="1500" rows="3" placeholder="Count every !hello and show me a private greeting with the count."></textarea></label>' +
    '<p>Combine timers, rewards, conditions, loops, alerts, sounds and moderator notices. Prepared chat messages always require your review and manual send.</p>' +
    '<div class="row"><select id="creator-provider" aria-label="AI provider"></select><button class="primary" id="creator-generate">Create draft</button></div>' +
    '<p id="creator-usage"></p><details><summary>Use your own AI chat</summary><p>Copy the instructions into Claude, ChatGPT or another assistant. Paste its JSON here.</p>' +
    '<button id="creator-copy">Copy prompt</button><textarea id="creator-json" aria-label="Automation JSON" rows="4" maxlength="12000"></textarea>' +
    '<button id="creator-import">Review JSON</button></details></section>' +
    '<section id="creator-digest" hidden><label>Messages<select id="creator-range"><option value="missed">Since pause or last catch-up</option><option value="recent">Latest chat</option></select></label>' +
    '<p id="creator-note"></p><div class="row"><button id="creator-local">Local highlights</button><button id="creator-summary" class="primary">Summarize</button><button id="creator-codex" hidden>Summarize with Codex</button></div></section>' +
    '<p role="status" id="creator-status"></p><div id="creator-results"></div>';
  document.body.append(dialog);
  const output = get('creator-results');
  const note = get('creator-status');
  const range = get('creator-range');
  const provider = get('creator-provider');
  let status, epoch = 0, last = 0, paused = 0, position = 0;
  const order = new WeakMap();
  const recent = new Map();
  function track(d) {
    if (d.from || d.msg.hidden) return;
    const key = d.msg.id && d.msg.platform + ':' + d.msg.id;
    if (key && recent.has(key)) {
      const previous = recent.get(key);
      order.set(d.row, previous.position);
      const oldRow = previous.ref.deref();
      if (oldRow) order.delete(oldRow);
      previous.ref = new WeakRef(d.row);
      return;
    }
    if (window.chatScrollPaused && !paused) paused = position + 1;
    order.set(d.row, ++position);
    if (key) recent.set(key, { position, ref: new WeakRef(d.row) });
    if (recent.size > 500) recent.delete(recent.keys().next().value);
  }
  window.addEventListener('chat-row', ({detail}) => track(detail));
  for (const row of chat.children) {
    const existing = window.chatRowData?.get(row);
    if (existing) track(existing);
  }
  const concealed = () => document.body.classList.contains('ct-private');
  function eligible(row) {
    const data = window.chatRowData?.get(row);
    return data && !data.from && !data.msg.otherChannel && !data.ignored && !data.msg.hidden && !data.msg.banned &&
      !row.classList.contains('removed') && !row.classList.contains('ct-ignore') && row.isConnected && !concealed();
  }
  function rows() {
    const start = range.value === 'missed' ? paused || last + 1 : 0;
    return [...chat.children].filter(row => eligible(row) && order.get(row) >= start).map(row => {
      const d = window.chatRowData.get(row);
      const line = d.text || d.msg.parts.map(p => p.text || p.alt).join('');
      return { row, text: line.trim().slice(0, 320), important: d.mention || d.highlight || d.msg.amount || line.includes('?') };
    }).filter(item => item.text).slice(-60);
  }
  async function request(change) {
    const res = await fetch('/api/chat-creator', change && {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...change, profile: status.profile, configured: status.configured }),
    });
    const result = await res.json();
    if (!res.ok || result.error) throw new Error(result.error || 'Could not complete this request.');
    return result;
  }
  function task(id, fn) {
    get(id).onclick = async () => {
      const current = ++epoch;
      note.textContent = 'Working…';
      output.replaceChildren();
      get(id).disabled = true;
      try {
        await fn(() => current === epoch && dialog.open);
        if (current === epoch && note.textContent === 'Working…') note.textContent = '';
      } catch (err) {
        if (current === epoch) note.textContent = err.message;
      } finally { get(id).disabled = false; }
    };
  }
  function mode(build) {
    epoch++;
    output.replaceChildren();
    note.textContent = '';
    get('creator-form').hidden = !build;
    get('creator-digest').hidden = build;
    get('creator-build').setAttribute('aria-pressed', String(build));
    get('creator-catch').setAttribute('aria-pressed', String(!build));
    if (!build) {
      range.value = !last && !paused ? 'recent' : 'missed';
      get('creator-note').textContent = 'Up to 60 messages from your main chat. Local highlights stay here. ' +
        (status.ready ? 'Summarize sends message text to ' + status.model + '.' : 'Configure a model in Ask AI or use an available CLI.');
    }
  }
  function usage() {
    get('creator-generate').disabled = !provider.value;
    get('creator-usage').textContent = provider.value === 'codex' ? 'Uses your signed-in Codex CLI and plan allowance. Bot chat history is excluded.'
      : provider.value === 'claude' ? 'Uses your signed-in Claude Code account. Only your request and drafting instructions are shared.'
      : provider.value ? 'Uses the model selected in Ask AI. API charges may apply.' : 'Configure Ask AI or sign in through Codex CLI or Claude Code, then reopen this window.';
  }
  provider.onchange = usage;
  get('creator-build').onclick = () => mode(true);
  get('creator-catch').onclick = () => mode(false);
  get('creator-close').onclick = () => dialog.close();
  window.addEventListener('chat-concealed', () => dialog.close());
  dialog.onclose = () => { epoch++; output.replaceChildren(); note.textContent = ''; };
  launch.onclick = async () => {
    if (concealed()) return;
    const current = ++epoch;
    get('creator-build').disabled = get('creator-catch').disabled = true;
    dialog.showModal();
    dialog.inert = true;
    note.textContent = 'Checking AI options…';
    try {
      const config = await request();
      if (current !== epoch) return;
      status = config;
      get('creator-build').disabled = get('creator-catch').disabled = false;
      provider.replaceChildren();
      if (status.ready) provider.add(new Option(status.model, 'model'));
      if (status.codex) provider.add(new Option('Codex CLI · ChatGPT', 'codex'));
      if (status.claude) provider.add(new Option('Claude Code', 'claude'));
      get('creator-codex').hidden = !status.codex;
      get('creator-summary').disabled = !status.ready;
      usage();
      mode(!paused);
    } catch (err) {
      if (current === epoch) {
        note.textContent = err.message;
        get('creator-form').hidden = get('creator-digest').hidden = true;
      }
    } finally { dialog.inert = false; }
  };
  const description = () => get('creator-request').value;
  task('creator-copy', async current => {
    const { prompt } = await request({ action: 'prompt', request: description() });
    if (!current()) return;
    try { await navigator.clipboard.writeText(prompt); note.textContent = 'Prompt copied.'; }
    catch { get('creator-json').value = prompt; get('creator-json').select(); note.textContent = 'Copy the selected prompt, then replace it with the reply.'; }
  });
  async function review(change, current) {
    const { draft } = await request(change);
    if (!current()) return;
    if (typeof window.editAutomation !== 'function') throw new Error('Enable Automations in this profile to review the draft.');
    dialog.close();
    window.editAutomation(draft);
  }
  task('creator-import', current => review({ action: 'import', json: get('creator-json').value }, current));
  task('creator-generate', current => review({ action: 'draft', request: description(), provider: provider.value }, current));
  async function summarize(local, current, codex = false) {
    const selected = rows();
    if (!local) {
      const encoder = new TextEncoder();
      while (encoder.encode(JSON.stringify(selected.map(s => s.text))).length > 55000) selected.shift();
    }
    if (!selected.length) throw new Error('No new visible messages. Try Latest chat.');
    if (codex && !window.confirm('Send text from ' + selected.length + ' chat messages to Codex for a summary? Messages can contain personal information. This uses your ChatGPT plan.')) return;
    const until = position;
    const items = local ? selected.map(({ text, important }, i) => ({ text, important, sources: [i + 1] }))
      .filter(item => item.important).slice(-10) : (await request({ action: 'catchup', lines: selected.map(s => s.text),
        ...(codex ? { provider: 'codex', confirmText: true } : {}) })).items;
    if (!current() || concealed()) return;
    for (const item of items) {
      const sources = item.sources.map(n => selected[n - 1]?.row);
      if (!sources.every(row => row && eligible(row))) continue;
      const p = document.createElement('p');
      p.textContent = item.text;
      sources.forEach((row, i) => {
        const link = document.createElement('button');
        link.textContent = '#' + item.sources[i];
        link.title = 'Show the original message';
        link.onclick = () => {
          if (!eligible(row) || !row.getClientRects().length) {
            note.textContent = 'Message unavailable or filtered out. Check All chat and your filters.';
            return;
          }
          dialog.close();
          chatNavigation();
          row.scrollIntoView({ block: 'center' });
          row.animate([{ backgroundColor: 'var(--active)' }, { backgroundColor: 'transparent' }], 1800);
        };
        p.append(' ', link);
      });
      output.append(p);
    }
    note.textContent = output.childElementCount ? 'Reviewed ' + selected.length + (selected.length === 1 ? ' message.' : ' messages.') + ' Select a number to jump to chat.'
      : 'No questions, mentions or highlights found.';
    last = until;
    paused = position > until ? until + 1 : 0;
  }
  task('creator-local', current => summarize(true, current));
  task('creator-summary', current => summarize(false, current));
  task('creator-codex', current => summarize(false, current, true));
})();
