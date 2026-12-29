// The editor never receives the live challenge list. OBS has its own read-only view.
window.voiceTriggers = ({ dlg, root, el, get, post, pick, armed, clock, TYPES, FIELDS }) => {
  const api = '/api/voice/triggers';
  const button = (text, onclick, className = '') => el('button', { type: 'button', onclick, className }, text);
  const input = (value = '', props = {}) => el('input', { value, ...props });
  const label = (name, node) => el('label', {}, name, node);
  const hint = text => el('p', { className: 'hint' }, text);
  const row = (...kids) => el('div', { className: 'vo-tools' }, ...kids);
  const number = (n, min, max) => input(n, { type: 'number', min, max });
  const options = rows => rows.map(r => [r.id, r.name]);
  const split = value => value.split(/[,\n]/).map(x => x.trim()).filter(Boolean);
  const status = el('p', { className: 'hint' });
  const error = el('p', { className: 'error', role: 'alert' });
  const editor = el('div');
  const live = el('div');
  const log = el('div');
  const obs = input(location.origin + '/voice-viewer.html', { readOnly: true });
  obs.onclick = () => obs.select();
  let revision, plan, blind, seq = 0;
  function show(s) {
    root.hidden = !s.enabled;
    if (!s.enabled) {
      error.textContent = '';
      log.replaceChildren();
      editor.replaceChildren();
      live.replaceChildren();
      plan = revision = null;
      return;
    }
    status.textContent = [s.listening ? 'Microphone connected' : 'No microphone input yet', s.size ? `Streamer mode · ${s.size} hidden words` : 'Challenge off',
      s.next ? 'Next word at ' + clock(s.next) : '', s.running ? 'Running' : '', s.spent ? s.spent + ' waiting to rearm' : ''].filter(Boolean).join(' · ');
    log.replaceChildren(...s.history.map(h => el('div', { className: 'vo-item' }, el('small', {}, clock(h.t)), h.text)));
    if (s.warning) error.textContent = s.warning;
    if (s.size) {
      editor.replaceChildren();
      plan = null;
      if (!live.childElementCount) {
        const word = input('', { placeholder: 'One word', maxLength: 100, autocomplete: 'off' });
        live.append(hint('Live text and transcript saving are paused. Only the OBS source shows the words.'),
          row(button('Add most frequent', () => send('add', { mode: 'frequent' })), button('Add random', () => send('add', { mode: 'random' }))),
          row(word, button('Add this word', () => { const value = word.value; word.value = ''; send('add', { mode: 'word', word: value }); })),
          button('End challenge', () => send('end')));
      }
    } else {
      live.replaceChildren();
      if (s.plan && (!plan || revision !== s.revision)) {
        plan = s.plan;
        draw();
      }
    }
    revision = s.revision;
  }
  async function refresh() {
    const request = ++seq;
    try {
      const s = await get(api + (plan ? '' : '?edit'));
      if (request !== seq) return;
      if (plan && s.enabled && s.revision !== revision) {
        plan = null;
        error.textContent = '';
        editor.replaceChildren();
        return refresh();
      }
      show(s);
    } catch (e) { if (request === seq) error.textContent = e.message; }
  }
  async function send(op, data = {}) {
    error.textContent = '';
    ++seq;
    if (op === 'dry' || op === 'run') log.parentElement.open = true;
    try {
      const s = await post(api, { op, revision, ...data });
      ++seq;
      show(s);
    } catch (e) { error.textContent = e.message; error.scrollIntoView({ block: 'nearest' }); }
  }
  root.append(el('h3', {}, 'Triggers & Actions'), status,
    row(button('Rearm', () => send('rearm')), button('Cancel run', () => send('cancel')),
      button('Stop all voice actions', () => send('stop'), 'vo-stop')),
    error, live, editor, el('details', {}, el('summary', {}, 'OBS viewer source'), label('Browser Source URL', obs),
      hint('Keep this source visible and its audio enabled for the buzzer. Hide the OBS preview from the player.')),
    el('details', {}, el('summary', {}, 'Run history'), log));

  function draw() {
    editor.replaceChildren(hint('Save actions, combine them in order, then choose what you say. New triggers use final sentences only.'));
    for (const [key, title] of [['lists', 'Word lists / tags'], ['actions', 'Actions'], ['groups', 'Groups & macros'], ['triggers', 'Triggers']]) {
      const panel = el('details', {}, el('summary', {}, title + ' · ' + plan[key].length));
      const slot = el('div');
      for (const item of plan[key]) {
        const extra = key === 'groups' ? [
          button('Dry run', () => send('dry', { id: item.id })),
          armed('Run', 'Run for real?', () => send('run', { id: item.id })),
        ] : [];
        const detail = key === 'actions' ? item.step.type : key === 'triggers' ? (item.enabled ? 'on' : 'off') : key === 'groups' ? item.steps.length + ' steps' : item.entries.length + ' entries';
        panel.append(el('div', { className: 'vo-item' }, el('span', {}, item.name, el('small', {}, ' · ' + detail)),
          ...extra, button('Edit', () => edit(key, slot, item)),
          armed('Delete', 'Sure?', () => send('save', { plan: { ...plan, [key]: plan[key].filter(r => r !== item) } }))));
      }
      panel.append(button('+ Add', () => edit(key, slot)), slot);
      editor.append(panel);
    }
    const c = plan.challenge;
    const pool = pick('Starting and random words', c.pool, [['', 'Choose a list'], ...options(plan.lists)]);
    const mode = pick('Add words', c.mode, [['frequent', 'Most frequent in each interval'], ['random', 'Random from starting list'], ['manual', 'Manual only']]);
    const start = number(c.start, 1, 50), max = number(c.max, 1, 50), minutes = number(c.minutes, 1, 1440);
    const exclude = el('textarea', { value: plan.exclude.join(', '), rows: 3 });
    editor.append(el('details', {}, el('summary', {}, 'Hidden word challenge & exclusions'),
      label('Words to ignore in all new triggers, separated by commas', exclude), pool.label, mode.label,
      el('div', { className: 'grid' }, label('Initial words', start), label('Maximum', max), label('Interval (minutes)', minutes)),
      hint('At the limit, the oldest word leaves first. Add a challenge trigger to run a group on a violation.'),
      button('Save settings', () => send('save', { plan: { ...plan, exclude: split(exclude.value),
        challenge: { pool: pool.sel.value, mode: mode.sel.value, start: +start.value, max: +max.value, minutes: +minutes.value } } }))),
      button('Start saved challenge', () => send('start'), 'primary'));
  }
  function edit(key, slot, item = {}) {
    const name = input(item.name, { maxLength: 80, placeholder: 'Name' });
    const box = el('div', { className: 'vo-form' }, label('Name', name));
    slot.replaceChildren(box);
    let read;
    if (key === 'lists') {
      const text = el('textarea', { rows: 5, value: (item.entries || []).join('\n') });
      box.append(label('Words or phrases, one per line or separated by commas', text), hint('Voice only. These lists never moderate chat.'));
      read = () => ({ entries: split(text.value) });
    } else if (key === 'actions') {
      const a = item.step || { type: 'buzzer' };
      const type = pick('Action', a.type, [['buzzer', 'OBS buzzer'], ['overlay', 'OBS viewer message'], ['wait', 'Wait'], ...TYPES]);
      const body = el('div');
      box.append(type.label, body);
      let fields;
      type.sel.onchange = () => {
        body.replaceChildren();
        const k = type.sel.value;
        const init = k === a.type ? a : {};
        if (k === 'wait') {
          const ms = number(init.ms ?? 500, 1, 60000);
          body.append(label('Milliseconds', ms));
          fields = () => ({ ms: +ms.value });
        } else if (k === 'overlay') {
          const message = input(init.message, { maxLength: 120 });
          body.append(label('Show for five seconds', message));
          fields = () => ({ message: message.value });
        } else if (k === 'buzzer') fields = () => ({});
        else fields = FIELDS[k](body, init, true);
      };
      type.sel.onchange();
      read = () => ({ step: { type: type.sel.value, ...fields() } });
    } else if (key === 'groups') {
      const steps = el('div');
      const add = id => {
        const p = pick('Step', id, options(plan.actions), 'Save an action first');
        const line = row(p.label, button('↑', () => { if (line.previousElementSibling) line.previousElementSibling.before(line); }),
          button('↓', () => { if (line.nextElementSibling) line.nextElementSibling.after(line); }), button('Remove', () => line.remove()));
        steps.append(line);
      };
      (item.steps || ['']).forEach(add);
      box.append(hint('For a macro, add key presses and waits in order. Use the same target for each key.'), steps, button('+ Step', () => add('')));
      read = () => ({ steps: [...steps.querySelectorAll('select')].map(s => s.value) });
    } else {
      const kind = pick('When I say', item.kind, [['phrase', 'Exact word or phrase'], ['list', 'Any entry from a list'], ['frequency', 'A word repeatedly'], ['challenge', 'A hidden word']]);
      const phrase = input(item.phrase, { maxLength: 100 });
      const list = pick('List', item.list, options(plan.lists), 'Save a list first');
      const group = pick('Run group', item.group, options(plan.groups), 'Save a group first');
      const count = number(item.count ?? 3, 1, 100), seconds = number(item.seconds ?? 60, 1, 3600);
      const cooldown = number(item.cooldown ?? 0, 0, 3600);
      const once = input('', { type: 'checkbox', checked: item.once ?? true });
      const enabled = input('', { type: 'checkbox', checked: item.enabled ?? false });
      const match = el('div');
      kind.sel.onchange = () => {
        const k = kind.sel.value;
        match.replaceChildren();
        if (k === 'list') match.append(list.label);
        if (k === 'frequency' || k === 'phrase') match.append(label('Listen for', phrase));
        if (k === 'frequency') match.append(row(label('Times', count), label('Within seconds', seconds)));
      };
      kind.sel.onchange();
      box.append(kind.label, match, group.label, label('Cooldown (seconds)', cooldown),
        row(label('Once per attempt', once), label('Enabled', enabled)));
      read = () => ({ kind: kind.sel.value, phrase: phrase.value, list: list.sel.value, group: group.sel.value, count: +count.value,
        seconds: +seconds.value, cooldown: +cooldown.value, once: once.checked, enabled: enabled.checked });
    }
    box.append(row(button('Cancel', () => slot.replaceChildren()), button('Save', () => {
      const record = { id: item.id || crypto.randomUUID(), name: name.value, ...read() };
      const rows = item.id ? plan[key].map(r => r === item ? record : r) : [...plan[key], record];
      send('save', { plan: { ...plan, [key]: rows } });
    }, 'primary')));
    name.focus();
  }
  setInterval(() => { if (dlg.open || dlg.offsetWidth) refresh(); }, 1500);
  return { refresh, sync(value) {
    if (blind === value) return;
    blind = value;
    if (value) { editor.replaceChildren(); log.replaceChildren(); error.textContent = ''; plan = null; }
    refresh();
  } };
};
