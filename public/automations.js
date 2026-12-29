// Main-window automation editor. Imported actions stay off until enabled.
(() => {
  const params = new URLSearchParams(location.search);
  if (['chat', 'overlay', 'popout'].some(k => params.has(k))) return;
  const open = document.getElementById('open-automations');
  if (!open) return;
  const el = (tag, text = '', className = '') => Object.assign(document.createElement(tag), { textContent: text, className });
  function group(...children) {
    const box = el('div', '', 'auto-row');
    box.append(...children);
    return box;
  }
  const dialog = el('dialog');
  dialog.id = 'automation-editor';
  dialog.setAttribute('aria-label', 'Automations');
  const error = el('div', '', 'error');
  error.setAttribute('role', 'alert');
  const body = el('div');
  const title = el('h2', 'Automations');
  const notices = el('div');
  notices.id = 'automation-notices';
  notices.setAttribute('role', 'status');
  let state, busy = false;
  function button(label, fn, css = '') {
    const b = el('button', label, css);
    b.type = 'button';
    b.onclick = async () => {
      if (busy) return;
      error.textContent = '';
      try { await fn(); } catch (e) { report(e); }
    };
    return b;
  }
  function report(e) {
    error.textContent = e.message || 'Could not load Automations.';
    error.scrollIntoView({ block: 'nearest' });
  }
  const header = group(title, button('Close', () => dialog.close()));
  dialog.append(header, body, error);
  document.body.append(dialog, notices);
  window.addEventListener('zzb-event', ({ detail }) => {
    if (detail.type !== 'automation-notice' || document.body.classList.contains('ct-private')) return;
    const line = el('div', detail.text);
    notices.append(line);
    while (notices.children.length > 4) notices.firstChild.remove();
    setTimeout(() => line.remove(), 6000);
  });

  async function request(change) {
    busy = true;
    body.inert = true;
    try {
      const res = await fetch('/api/automations', change && {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile: state.profile, revision: state.revision, ...change }),
      });
      const result = await res.json();
      if (!res.ok || result.error) throw new Error(result.error || 'Could not load automations.');
      state = result;
      return result;
    } finally { busy = false; body.inert = false; }
  }
  const change = async data => { await request(data); list(); };
  const triggers = {
    manual: 'Manual or deck button', chat: 'Chat message', command: 'Chat command', mention: 'Mention',
    follow: 'Follow', sub: 'Subscription', resub: 'Renewal', gift: 'Gift', raid: 'Raid',
    bits: 'Bits', superchat: 'Super Chat', member: 'YouTube membership',
    reward: 'Channel reward', obs: 'OBS event', external: 'Developer event', timer: 'Recurring timer',
  };
  const queues = { main: 'Main', alerts: 'Alerts', music: 'Music', background: 'Background' };
  const presets = { bell: 'Bell', chime: 'Chime', pop: 'Pop', success: 'Success' };
  let sounds = presets;
  const platforms = { '': 'All platforms', twitch: 'Twitch', youtube: 'YouTube', kick: 'Kick', tiktok: 'TikTok' };
  const steps = { notify: 'Desk notice', draft: 'Prepare chat message', moderators: 'Notify moderators',
    alert: 'Overlay alert', sound: 'Play sound', wait: 'Delay', if: 'Continue if', branch: 'If / else', repeat: 'Repeat',
    set: 'Set variable', add: 'Add number', multiply: 'Multiply', append: 'Append text', push: 'Add to list', put: 'Set object field' };
  const operators = { eq: 'equals', ne: 'does not equal', contains: 'contains', gte: 'at least', lte: 'at most' };
  const example = {
    name: 'Count greetings', trigger: { type: 'command', value: '!hello' },
    steps: [{ type: 'add', key: 'greetings', value: 1 }, { type: 'notify', text: 'Hello {user}! Greeting number {greetings}.' }],
  };
  const templates = {
    'New action': { name: '', trigger: { type: 'manual' }, steps: [{ type: 'notify', text: 'Ready!' }] },
    'Count greetings': example,
    'Personal counter': { name: 'Personal counter', scope: 'viewer', trigger: { type: 'command', value: '!visit' },
      steps: [{ type: 'add', key: 'visits', value: 1 }, { type: 'notify', text: '{user} has checked in {visits} times.' }] },
    'Large raid': { name: 'Large raid', trigger: { type: 'raid', platform: 'twitch' }, steps: [
      { type: 'if', key: 'amount', op: 'gte', value: '20' }, { type: 'notify', text: '{user} brought {amount} viewers!' },
    ] },
    'Raid celebration': { name: 'Raid celebration', queue: 'alerts', trigger: { type: 'raid', platform: 'twitch' }, steps: [
      { type: 'branch', key: 'amount', op: 'gte', value: '20',
        then: [{ type: 'alert', text: 'Welcome {user} and {amount} raiders!' }, { type: 'sound', sound: 'chime' },
          { type: 'draft', text: 'Thanks for bringing your community over, {user}!' },
          { type: 'moderators', text: 'Please help welcome the raiders from {user}.' }],
        else: [{ type: 'notify', text: 'Raid from {user}' }] },
    ] },
  };

  function describe(run) {
    const effects = [...run.notices, ...(run.cues || []).map(c => c.type === 'sound'
      ? 'Sound · ' + (sounds[c.sound] || c.sound) : steps[c.type] + ' · ' + c.text),
      ...Object.entries(run.changes).map(([k, v]) => k + ' = ' + v)];
    return [run.status, run.detail, ...effects].filter(Boolean).join(' · ');
  }
  function trace(run) {
    const details = el('details');
    details.append(el('summary', 'Inspect steps · ' + queues[run.queue]));
    const rows = el('ol');
    for (const line of run.trace) rows.append(el('li', line));
    details.append(rows);
    return details;
  }
  function exportDraft(draft) {
    const link = el('a');
    link.download = 'automation.json';
    link.href = URL.createObjectURL(new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' }));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 15000);
  }
  function importDraft() {
    const file = el('input');
    file.type = 'file';
    file.accept = '.json,application/json';
    file.onchange = async () => {
      try {
        const source = file.files[0];
        if (!source) return;
        if (source.size > 48000) throw new Error('Choose one action file smaller than 48 KB.');
        const draft = JSON.parse(await source.text());
        await request({ action: 'test', draft });
        edit(draft);
      } catch (err) { report(err); }
    };
    file.click();
  }
  function list() {
    title.textContent = 'Automations';
    body.replaceChildren(el('p', 'Each queue runs in order. Separate queues can run at the same time. Chat drafts require your review and a manual send. Moderator notices reach paired decks with inbox access. Alerts and sounds can go live.', 'hint'));
    const tools = group();
    for (const [label, draft] of Object.entries(templates)) tools.append(button(label, () => edit(draft), label === 'New action' ? 'primary' : ''));
    tools.append(button('Import JSON', importDraft), button('Refresh', () => change()));
    body.append(tools);
    if (!state.actions.length) body.append(el('p', 'Start with a blank action or try a template above.'));
    for (const action of state.actions) {
      const { id, enabled, ...draft } = action;
      const details = el('div', '', 'auto-grow');
      details.append(el('strong', draft.name), el('small', [
        enabled ? 'On' : 'Off', triggers[draft.trigger.type], draft.trigger.platform, draft.trigger.value, queues[draft.queue || 'main'],
        draft.scope === 'viewer' ? 'Per viewer' : '',
      ].filter(Boolean).join(' · ')));
      const row = group(details);
      row.classList.add('auto-item');
      if (enabled && draft.trigger.type === 'manual') row.append(button('Run', async () => {
        row.append(el('small', 'Running…'));
        await change({ action: 'run', id });
      }));
      const remove = button('Remove', () => {
        if (remove.textContent === 'Confirm removal') return change({ action: 'remove', id });
        remove.textContent = 'Confirm removal';
        setTimeout(() => { remove.textContent = 'Remove'; }, 4000);
      });
      row.append(button(enabled ? 'Disable' : 'Enable', () => change({ action: 'toggle', id, enabled: !enabled })),
        button('Edit', () => edit(draft, id)), button('Export', () => exportDraft(draft)), remove);
      body.append(row);
    }
    const queueList = el('details');
    queueList.append(el('summary', 'Queues · ' + state.pending + ' pending'),
      el('p', 'Pause holds waiting actions and blocks new events. The current action finishes. Clear cancels waiting actions and interrupts delays.', 'hint'));
    for (const lane of state.queues) {
      const operation = async op => {
        await change({ action: 'queue', queue: lane.name, operation: op });
        body.querySelector('details').open = true;
      };
      const line = group(el('span', [queues[lane.name], lane.pending + ' pending', lane.dropped + ' dropped'].join(' · '), 'auto-grow'),
        button(lane.paused ? 'Resume' : 'Pause', () => operation(lane.paused ? 'resume' : 'pause')));
      if (lane.pending) line.append(button('Clear queue', () => operation('clear')));
      queueList.append(line);
    }
    body.append(queueList);
    body.append(el('h3', 'Variables'));
    if (state.viewerCount) {
      const clear = button('Clear viewer data', () => {
        if (clear.textContent === 'Confirm clear') return change({ action: 'clearViewers' });
        clear.textContent = 'Confirm clear';
        setTimeout(() => { clear.textContent = 'Clear viewer data'; }, 4000);
      });
      body.append(group(el('span', 'Per-viewer variables saved for ' + state.viewerCount + ' accounts', 'auto-grow'), clear));
    }
    if (state.saveError) body.append(el('p', state.saveError, 'error'));
    if (!Object.keys(state.variables).length) body.append(el('div', 'No saved values yet.'));
    for (const [key, value] of Object.entries(state.variables)) {
      const forget = button('Clear', () => {
        if (forget.textContent === 'Confirm') return change({ action: 'forget', key });
        forget.textContent = 'Confirm';
        setTimeout(() => { forget.textContent = 'Clear'; }, 4000);
      });
      body.append(group(el('code', key + ' = ' + value, 'auto-grow'), forget));
    }
    body.append(el('h3', 'Run history'), el('p', state.pending + ' queued or running · ' + state.dropped + ' dropped · Refresh to update', 'hint'));
    for (const run of state.history) {
      const entry = el('div', '', 'auto-item');
      entry.append(el('strong', (run.test ? 'Test · ' : '') + run.name),
        el('small', new Date(run.time).toLocaleTimeString() + ' · ' + describe(run)), trace(run));
      body.append(entry);
    }
  }

  function field(caption, value, changeValue, choices, numeric = false) {
    const label = el('label', caption);
    const input = el(choices ? 'select' : 'input');
    if (choices) for (const [key, name] of Object.entries(choices)) input.add(new Option(name, key));
    else if (numeric) input.type = 'number';
    input.value = String(value ?? '');
    input[choices ? 'onchange' : 'oninput'] = () => changeValue(numeric ? Number(input.value) : input.value);
    label.append(input);
    return label;
  }
  function edit(source, id) {
    const draft = structuredClone(source);
    const test = { user: 'viewer_01', platform: draft.trigger.platform || 'twitch', message: draft.trigger.value || 'Hello!', amount: '25', channel: 'example' };
    title.textContent = id ? 'Edit action' : 'New action';
    const trigger = draft.trigger;
    const start = group();
    function renderTrigger() {
      start.replaceChildren(field('When', trigger.type, v => {
        trigger.type = v;
        delete trigger.value;
        if (!['chat', 'command', 'mention'].includes(v)) delete draft.scope;
        if (['manual', 'obs', 'timer'].includes(v)) delete trigger.platform;
        if (v === 'timer') trigger.value = '60';
        if (v === 'command') trigger.value = '!hello';
        renderTrigger();
      }, triggers));
      if (!['manual', 'obs', 'timer'].includes(trigger.type)) start.append(field('Platform', trigger.platform, v => {
        if (v) trigger.platform = v;
        else delete trigger.platform;
      }, platforms));
      const label = { command: 'Command', chat: 'Contains (optional)', mention: 'Name (defaults to channel)', reward: 'Reward name or ID (blank for all)',
        obs: 'OBS event (blank for all)', external: 'Event name (blank for all)', timer: 'Every 10–86400 seconds' }[trigger.type];
      if (label) start.append(field(label, trigger.value, v => { trigger.value = v; }));
      if (['chat', 'command', 'mention'].includes(trigger.type)) {
        start.append(field('Save variables', draft.scope || 'profile', v => {
          draft.scope = v;
          renderTrigger();
        }, { profile: 'Shared in profile', viewer: 'Per viewer' }));
        if (draft.scope === 'viewer') start.append(el('small', 'Saves up to 12 variables per account on this computer for up to 1000 viewers. Requires a platform account ID. Tests start with empty viewer data.'));
      }
      if (trigger.type === 'obs') start.append(el('small', 'Use scene, stream-start, stream-stop, record-start, record-stop, connected, connecting, off or error. Scene name is in {message}.'));
      if (trigger.type === 'reward') start.append(el('small', 'Use the reward ID for redemptions with viewer text.'));
    }
    renderTrigger();
    const stack = el('div');
    function renderSteps() {
      stack.replaceChildren();
      buildSteps(stack, draft.steps, '');
    }
    function buildSteps(container, list, prefix) {
      list.forEach((step, index) => {
        const number = prefix + (index + 1);
        const row = group(field('Step ' + number, step.type, type => {
          const defaults = { notify: { text: 'Hello {user}!' }, wait: { ms: 1000 }, if: { key: 'amount', op: 'gte', value: '1' },
            draft: { text: 'Thanks, {user}!' }, moderators: { text: 'Please check chat.' },
            alert: { text: 'Welcome {user}!' }, sound: { sound: 'bell' }, repeat: { count: 2, steps: [{ type: 'notify', text: 'Hello!' }] },
            branch: { key: 'amount', op: 'gte', value: '1', then: [{ type: 'notify', text: 'Matched' }], else: [] },
            push: { key: 'names', value: '{user}' }, put: { key: 'stats', field: 'last', value: '{user}' },
            set: { key: 'total', value: '0' }, append: { key: 'names', value: ' {user}' } };
          list[index] = { type, ...(defaults[type] || { key: 'total', value: 1 }) };
          renderSteps();
        }, steps));
        row.classList.add('auto-step');
        if (step.type === 'notify') row.append(field('Private notice', step.text, v => { step.text = v; }));
        else if (step.type === 'draft') row.append(field('Chat draft · review before sending', step.text, v => { step.text = v; }));
        else if (step.type === 'moderators') row.append(field('Notice to paired moderator inboxes', step.text, v => { step.text = v; }));
        else if (step.type === 'alert') row.append(field('On-stream text', step.text, v => { step.text = v; }));
        else if (step.type === 'sound') row.append(field('Sound', step.sound, v => { step.sound = v; },
          sounds[step.sound] ? sounds : { ...sounds, [step.sound]: 'Missing clip · choose a sound' }));
        else if (step.type === 'repeat') row.append(field('Times', step.count, v => { step.count = v; }, null, true));
        else if (step.type === 'wait') row.append(field('Milliseconds', step.ms, v => { step.ms = v; }, null, true));
        else {
          row.append(field('Variable', step.key, v => { step.key = v; }));
          if (step.type === 'if' || step.type === 'branch') row.append(field('Comparison', step.op, v => { step.op = v; }, operators));
          if (step.type === 'put') row.append(field('Field', step.field, v => { step.field = v; }));
          row.append(field('Value', step.value, v => { step.value = v; }));
        }
        function move(offset) {
          list.splice(index + offset, 0, ...list.splice(index, 1));
          renderSteps();
        }
        if (index) row.append(button('↑', () => move(-1)));
        if (index + 1 < list.length) row.append(button('↓', () => move(1)));
        row.append(button('Remove', () => { list.splice(index, 1); renderSteps(); }));
        container.append(row);
        function nested(label, children, suffix) {
          const child = el('div', '', 'auto-nested');
          child.append(el('strong', label));
          buildSteps(child, children, number + suffix + '.');
          child.append(button('Add step · ' + label, () => { children.push({ type: 'notify', text: 'Hello!' }); renderSteps(); }));
          container.append(child);
        }
        if (step.type === 'repeat') nested('Repeat', step.steps, '');
        if (step.type === 'branch') {
          nested('Then', step.then, 'a');
          nested('Otherwise', step.else ??= [], 'b');
        }
      });
    }
    renderSteps();
    const preview = el('div', '', 'auto-preview');
    preview.setAttribute('role', 'status');
    const sandbox = el('details');
    sandbox.append(el('summary', 'Sample event for testing'));
    const fields = group();
    for (const key of Object.keys(test)) fields.append(field(key, test[key], v => { test[key] = v; }, key === 'platform' ? platforms : null));
    sandbox.append(fields);
    body.replaceChildren(group(field('Name', draft.name, v => { draft.name = v; }), field('Queue', draft.queue || 'main', v => { draft.queue = v; }, queues),
      field('Cooldown (seconds)', draft.cooldownSeconds ?? 0, v => { draft.cooldownSeconds = v; }, null, true)), start, el('h3', 'Then'),
      el('p', 'Use {user}, {message}, {platform}, {amount}, {channel}, {command}, {kind} or a saved variable like {total}. A failed condition stops the remaining steps.', 'hint'),
      el('p', 'Read a list with {names.0} or {names.length}, an object with {stats.last}. Each variable holds up to 500 characters.', 'hint'),
      stack, button('Add step', () => { draft.steps.push({ type: 'notify', text: 'Hello {user}!' }); renderSteps(); }),
      sandbox, el('p', 'Test skips delays and previews all effects privately. Alerts, sounds, drafts and moderator messages share a limit of 8 cues per 5 seconds. A cooldown spaces out runs of this action.', 'hint'), preview,
      group(button('Test', async () => {
        const result = await request({ action: 'test', draft, context: test });
        preview.replaceChildren(el('span', 'Preview · ' + describe(result.preview)), trace(result.preview));
      }), button('Cancel', list), button('Save disabled', () => change({ action: 'save', id, draft }), 'primary')));
    dialog.scrollTop = 0;
  }

  window.editAutomation = async draft => {
    if (busy) return;
    error.textContent = '';
    body.replaceChildren();
    if (!dialog.open) dialog.showModal();
    try {
      const clips = fetch('/api/studio/sounds').then(r => r.ok ? r.json() : {}).catch(() => ({}));
      await request();
      sounds = { ...presets };
      for (const clip of (await clips).sounds || []) sounds[clip.id] = clip.name;
      if (draft) edit(draft);
      else list();
    } catch (e) { report(e); }
  };
  open.onclick = () => window.editAutomation();
  new MutationObserver(() => {
    if (document.body.classList.contains('ct-private')) {
      notices.replaceChildren();
      dialog.close();
    }
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
})();
