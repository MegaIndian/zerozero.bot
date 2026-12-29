// People: private notes about a chatter, and your own buttons on each chat message.
// Adds to the strip moderation.js shows when you hover a message, marks people you have a
// note on, and builds the People panel (Your buttons | Notes). None of it is on the overlay.
(() => {
  const strip = window.zzbModTools;
  if (!strip) return; // the overlay has no buttons
  const chat = document.getElementById('chat');
  const NOTE_ICON = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false"><path fill="currentColor" d="M3 1.5h10A1.5 1.5 0 0 1 14.5 3v6.5l-5 5H3A1.5 1.5 0 0 1 1.5 13V3A1.5 1.5 0 0 1 3 1.5z"/><path fill="none" stroke="var(--background)" stroke-width="1.3" stroke-linecap="round" d="M4.5 5.5h7M4.5 8.5h4"/></svg>';
  const UNITS = [[86400, 'days'], [3600, 'hours'], [60, 'minutes'], [1, 'seconds']];
  const VARS = [
    ['{user}', 'the name of the person you pressed it on'],
    ['{platform}', 'Twitch or YouTube'],
    ['{channel}', 'your channel'],
    ['{count}', 'times this button was pressed'],
    ['{random:a|b|c}', 'one of these at random'],
  ];

  let state = null; // null while the feature is off in this profile
  let notesOn = new Map(); // "twitch:123" -> person

  function el(tag, props = {}, ...kids) {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids);
    return n;
  }
  const button = (textContent, onclick, className = '') => el('button', { type: 'button', textContent, onclick, className });
  const keyOf = (p) => `${p.platform}:${p.userId}`;
  const personOf = (row) => ({ platform: row.dataset.platform, userId: row.dataset.userId, user: row.dataset.user });
  const when = (t) => (t ? new Date(t).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' }) : '');

  async function post(path, body, file) {
    const headers = file ? {
      'Content-Type': 'application/octet-stream',
      'X-Chat-Button': encodeURIComponent(JSON.stringify(body)),
    } : { 'Content-Type': 'application/json' };
    const r = await fetch(`/api/people/${path}`, {
      method: 'POST',
      headers,
      body: file ?? JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'That did not work.');
    apply(data);
    return data;
  }

  // ---------- the mark next to a name ----------
  function markRow(row) {
    const head = row.querySelector('.head');
    if (!head) return;
    const person = notesOn.get(keyOf(row.dataset));
    let mark = head.querySelector('.note-mark');
    if (!person && !mark) return;
    if (!person) mark.remove();
    else {
      if (!mark) {
        mark = el('button', { type: 'button', className: 'note-mark', innerHTML: NOTE_ICON });
        mark.onclick = () => openCard(personOf(row));
        head.insertBefore(mark, head.querySelector('.who'));
      }
      mark.title = person.notes.map((n) => n.text).join('\n');
      mark.setAttribute('aria-label', `Your notes on ${row.dataset.user}`);
    }
    fitName(head.querySelector('.user')); // app.js: the name has less (or more) room now
  }
  new MutationObserver((list) => {
    for (const m of list) for (const n of m.addedNodes) if (n.classList?.contains('msg')) markRow(n);
  }).observe(chat, { childList: true });

  // ---------- the buttons in the hover strip ----------
  function fillStrip(row) {
    strip.own.replaceChildren();
    if (!state) return;
    // Someone already removed can still get a note, like why you banned them.
    if (!strip.noteOnly(row)) {
      for (const b of state.buttons) {
        if (stepsOf(b).some(s => s.action === 'spotlight') && (!state.spotlight || row.classList.contains('banned-row'))) continue;
        const x = button(b.label, () => press(b, row), 'own');
        x.title = `${row.dataset.user} — ${describe(b)}`;
        if (row.dataset.platform === 'youtube' && stepsOf(b).some((s) => ['say', 'command'].includes(s.action))) {
          x.disabled = true;
          x.title = 'The bot can’t post in YouTube chat yet';
        }
        strip.own.append(x);
      }
    }
    const note = button(notesOn.has(keyOf(row.dataset)) ? 'Notes' : 'Note', () => openCard(personOf(row)));
    note.title = `Your private notes on ${row.dataset.user}`;
    strip.own.append(note);
  }
  strip.onAttach = fillStrip;
  strip.notesOn = () => !!state;

  async function press(b, row) {
    try {
      const done = await post('press', { id: b.id, messageId: row.dataset.id, ...personOf(row) });
      strip.showResult(done.result, { actions: done.undo ? [['Undo', () => strip.act(row, 'unban')]] : [] });
    } catch (e) {
      strip.showProblem(e.message);
    }
  }

  function lengthOf(seconds) {
    const [size, unit] = UNITS.find(([s]) => seconds % s === 0);
    return { n: seconds / size, size, text: `${seconds / size} ${seconds === size ? unit.slice(0, -1) : unit}` };
  }
  const stepsOf = (b) => [b, ...(b.more || [])];
  function describe(b) {
    return stepsOf(b).map(describeStep).join(' → ');
  }
  function describeStep(b) {
    if (b.action === 'command') {
      const cmd = state.commands.find((c) => c.id === b.commandId);
      return cmd ? `Posts the ${cmd.trigger} reply for this viewer` : 'Choose an enabled Twitch command';
    }
    if (b.action === 'spotlight') return `Show on stream · ${b.sound}${b.seconds ? ' · ' + b.seconds + 's' : ''}`;
    if (b.action === 'say') return `Says in Twitch chat: ${b.text}`;
    if (b.action === 'timeout') return `Times them out for ${lengthOf(b.seconds).text}${b.text ? `, reason: ${b.text}` : ''}`;
    if (b.action === 'note') return `Adds a note to them: ${b.text}`;
    const counter = state.counters.find((c) => c.id === b.counterId);
    return counter ? `${b.by > 0 ? 'Adds 1 to' : 'Takes 1 off'} the counter ${counter.name}` : 'Its counter was deleted or is switched off';
  }

  // ---------- one person's notes (the card and the Notes tab both use this) ----------
  function noteList(person, fail) {
    const ul = el('ul', { className: 'note-list' });
    for (const n of notesOn.get(keyOf(person))?.notes ?? []) {
      let armed;
      const remove = button('Remove', async () => {
        if (!armed) {
          remove.textContent = 'Sure?';
          remove.classList.add('danger');
          armed = setTimeout(() => { armed = null; remove.textContent = 'Remove'; remove.classList.remove('danger'); }, 3000);
          return;
        }
        clearTimeout(armed);
        try { await post('note/remove', { ...person, id: n.id }); } catch (e) { fail(e.message); }
      });
      remove.setAttribute('aria-label', `Remove the note: ${n.text}`);
      ul.append(el('li', {}, el('div', { className: 'note-text' }, n.text, el('small', { textContent: when(n.time) })), remove));
    }
    return ul;
  }

  // The card sits over the chat's corner and stays put while chat scrolls.
  const card = el('section', { id: 'note-card', hidden: true });
  card.setAttribute('aria-labelledby', 'note-title');
  card.innerHTML = `
    <div class="note-head"><h2 id="note-title"></h2><button type="button" class="x" aria-label="Close">✕</button></div>
    <details id="note-past" hidden><summary></summary><ul class="note-list"></ul></details>
    <p id="note-nopast" class="hint" hidden></p>
    <div id="note-items"></div>
    <form>
      <textarea name="text" rows="2" maxlength="500" placeholder="Only you see this" aria-label="New note" required></textarea>
      <p class="error" hidden></p>
      <div class="row"><button class="primary">Add note</button></div>
    </form>`;
  document.getElementById('main').append(card);
  const cardForm = card.querySelector('form');
  const cardError = (msg) => {
    const p = card.querySelector('.error');
    p.textContent = msg || '';
    p.hidden = !msg;
  };
  let shown = null;
  const renderCard = () => card.querySelector('#note-items').replaceChildren(noteList(shown, cardError));

  // Timeouts and bans from the Activity list, so nobody has to write them down.
  const times = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
  const PAST = { timeout: 'Timed out', ban: 'Banned', unban: 'Unbanned' };
  async function loadPast() {
    const person = shown;
    const box = card.querySelector('#note-past');
    const none = card.querySelector('#note-nopast');
    let past;
    try {
      const r = await fetch(`/api/people/past?${new URLSearchParams(person)}`);
      if (!r.ok) throw new Error();
      past = await r.json();
    } catch { /* said below */ }
    if (shown !== person) return; // another card was opened meanwhile
    none.textContent = past ? 'No timeouts or bans seen in the past year.' : 'Could not load past timeouts and bans.';
    none.hidden = past?.items.length > 0;
    box.hidden = !none.hidden;
    if (box.hidden) return;
    // YouTube only says that a mod removed them, not whether it was a ban or a timeout.
    const words = person.platform === 'youtube' ? { ...PAST, ban: 'Removed by a mod' } : PAST;
    const said = Object.keys(PAST).filter((k) => past.count[k]).map((k) => `${words[k]} ${times(past.count[k])}`).join(', ');
    box.querySelector('summary').textContent = `${said[0]}${said.slice(1).toLowerCase()} in the past year`;
    box.querySelector('ul').replaceChildren(...past.items.map((a) => {
      const what = words[a.kind] + (a.duration ? ` for ${lengthOf(a.duration).text}` : '');
      const why = person.platform === 'twitch' && a.reason ? `: ${a.reason}` : '';
      return el('li', {}, el('div', { className: 'note-text' }, what + why, el('small', { textContent: when(a.time) + (a.moderator ? ` by ${a.moderator}` : '') })));
    }));
  }

  function openCard(person) {
    // A note half written about someone else never ends up on this person.
    if (!shown || keyOf(shown) !== keyOf(person)) {
      cardForm.reset();
      card.querySelector('#note-past').hidden = card.querySelector('#note-nopast').hidden = true;
      card.querySelector('#note-past').open = false;
    }
    shown = person;
    card.querySelector('h2').textContent = `Notes on ${person.user}`;
    cardError('');
    renderCard();
    loadPast();
    card.hidden = false;
    cardForm.text.focus();
  }
  window.showPersonNotes = openCard;
  function closeCard() {
    card.hidden = true;
    shown = null;
  }
  card.querySelector('.x').onclick = closeCard;
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); closeCard(); }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target === cardForm.text) { e.preventDefault(); cardForm.requestSubmit(); }
  });
  cardForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const person = shown;
    const text = cardForm.text.value;
    try {
      await post('note', { ...person, text });
      if (shown === person && cardForm.text.value === text) cardForm.reset();
      cardError('');
    } catch (err) {
      cardError(err.message);
    }
  });

  // ---------- the People panel ----------
  const css = el('link', { rel: 'stylesheet', href: '/people.css' });
  document.head.append(css);
  const ico = el('span', { className: 'ico', textContent: '@' });
  ico.setAttribute('aria-hidden', 'true');
  const openBtn = el('button', { type: 'button', id: 'open-people', className: 'nav-item' }, ico, 'People');
  (document.getElementById('open-commands') ?? document.getElementById('open-predictions')).after(openBtn);

  const dlg = el('dialog', { id: 'people', className: 'wide' });
  dlg.setAttribute('aria-labelledby', 'ppl-title');
  dlg.innerHTML = `
    <div class="dlg-head"><h2 id="ppl-title">People</h2><button type="button" data-close aria-label="Close">✕</button></div>
    <div class="cmd-tabs" role="tablist">
      <button type="button" role="tab" data-tab="buttons">Your buttons</button>
      <button type="button" role="tab" data-tab="notes">Notes</button>
    </div>
    <section id="ppl-buttons">
      <p class="hint">Your own buttons, next to Time out and Ban when you hover a chat message. Run up to five actions in order. Put a timeout last. Undo only reverses the timeout.</p>
      <div id="btn-list" class="cmd-list"></div>
      <div class="row"><button type="button" class="primary" id="btn-new">+ New button</button>
        <button type="button" id="clear-spotlight">Clear message from stream</button></div>
    </section>
    <form id="btn-form" hidden>
      <label>Name on the button <input name="label" maxlength="20" placeholder="Welcome" autocomplete="off" required></label>
      <div id="btn-steps"></div>
      <button type="button" id="btn-add">+ Add action</button>
      <p class="hint">Actions run in order. Put a timeout last. Undo only reverses the timeout.</p>
      <template id="btn-step">
      <fieldset>
      <legend></legend>
      <label>What it does
        <select name="action">
          <option value="say">Say something in Twitch chat</option>
          <option value="command">Post a saved command reply in Twitch chat</option>
          <option value="timeout">Time them out</option>
          <option value="note">Add a note to them</option>
          <option value="spotlight">Show on stream</option>
          <option value="counter">Change a counter</option>
        </select>
      </label>
      <label data-for="command">Command <select name="commandId"></select></label>
      <p class="hint" data-for="command">Enable a Twitch reply in Commands to use it here. Both {user} and {target} mean the selected viewer.</p>
      <div data-for="spotlight">
        <label>Sound <select name="sound"><option value="whoosh">Whoosh</option><option value="pop">Pop</option><option value="chime">Chime</option><option value="custom">Custom sound</option><option value="none">None</option></select></label>
        <div class="custom-sound" hidden>
          <label>Choose an audio file <span data-sound-limit></span>
            <input type="file" name="clip" accept="audio/*">
          </label>
          <audio class="sound-preview" aria-label="Preview sound" controls preload="none" hidden></audio>
        </div>
        <label>Seconds on screen (0 keeps it until replaced) <input type="number" name="duration" min="0" value="0" required></label>
        <label>OBS Browser Source <input name="sourceUrl" readonly></label>
        <button type="button" class="copy-spotlight">Copy link</button>
      </div>
      <div class="tmr-grid" data-for="timeout">
        <label>How long <input name="howLong" type="number" min="1" max="1209600" step="1" value="10"></label>
        <label>Unit <select name="unit"><option value="1">seconds</option><option value="60" selected>minutes</option><option value="3600">hours</option><option value="86400">days</option></select></label>
      </div>
      <div class="tmr-grid" data-for="counter">
        <label>Counter <select name="counterId"></select></label>
        <label>Change <select name="by"><option value="1">Add 1</option><option value="-1">Take 1 off</option></select></label>
      </div>
      <p class="hint" data-for="counter" data-empty>No counters yet. Make one in Commands, on the Counters tab.</p>
      <div data-for="say timeout note">
        <label><span data-label></span> <textarea name="text" rows="2" maxlength="500"></textarea></label>
        <div class="cmd-vars" data-vars aria-label="Insert a fill-in"></div>
      </div>
      <button type="button" class="remove-step">Remove action</button>
      </fieldset>
      </template>
      <div class="row"><button type="button" id="btn-cancel">Cancel</button><button class="primary">Save button</button></div>
    </form>
    <section id="ppl-notes">
      <p class="hint">Only you see these, in this app. They stay with someone who changes their name.</p>
      <label>Find <input id="ppl-find" type="search" placeholder="a name, or a word in a note" autocomplete="off"></label>
      <div id="ppl-list"></div>
    </section>
    <p class="error" id="ppl-error" hidden></p>`;
  document.body.append(dlg);

  const $ = (id) => document.getElementById(id);
  const form = $('btn-form');
  let tab = 'buttons';
  let editing = null; // the button being edited, or {} for a new one
  const showError = (msg) => {
    $('ppl-error').textContent = msg || '';
    $('ppl-error').hidden = !msg;
  };

  $('clear-spotlight').onclick = async () => {
    try { await post('clear-spotlight', {}); strip.showResult('Message cleared.'); }
    catch (err) { showError(err.message); }
  };

  function renderButtons() {
    $('clear-spotlight').hidden = !state.spotlight;
    const list = $('btn-list');
    list.replaceChildren();
    for (const b of state.buttons) {
      let armed = false;
      const del = button('Delete', async () => {
        if (!armed) { armed = true; del.textContent = 'Sure?'; del.className = 'danger'; return; }
        try { await post('button/delete', { id: b.id }); showError(''); } catch (e) { showError(e.message); }
      });
      list.append(el('div', { className: 'cmd-row' },
        el('div', { className: 'cmd-main' }, el('b', { textContent: b.label }), el('span', { className: 'cmd-text', textContent: describe(b), title: describe(b) })),
        button('Edit', () => openForm(b)), del));
    }
    $('btn-new').disabled = state.buttons.length >= state.limits.buttons;
    $('btn-new').title = $('btn-new').disabled ? `${state.limits.buttons} is the most buttons` : '';
  }

  function renderNotes() {
    const find = $('ppl-find').value.trim().toLowerCase();
    const found = state.people
      .filter((p) => !find || p.user.toLowerCase().includes(find) || p.notes.some((n) => n.text.toLowerCase().includes(find)))
      .sort((a, b) => b.notes[0].time - a.notes[0].time);
    const list = $('ppl-list');
    if (!found.length) {
      list.replaceChildren(el('p', { className: 'hint', textContent: state.people.length ? 'Nobody matches.' : 'No notes yet. Hover a chat message and press Note.' }));
      return;
    }
    list.replaceChildren(...found.slice(0, 200).map((p) =>
      el('div', { className: 'ppl-row' }, el('div', { className: 'ppl-name' }, platformBadge(p.platform), el('b', { textContent: p.user })), noteList(p, showError))));
    if (found.length > 200) list.append(el('p', { className: 'hint', textContent: `Showing 200 of ${found.length}. Type a name to find the rest.` }));
  }

  function render() {
    if (!state) return;
    for (const b of dlg.querySelectorAll('.cmd-tabs button')) {
      b.setAttribute('aria-selected', String(b.dataset.tab === tab));
      b.classList.toggle('active', b.dataset.tab === tab);
    }
    $('ppl-buttons').hidden = tab !== 'buttons' || !!editing;
    form.hidden = tab !== 'buttons' || !editing;
    $('ppl-notes').hidden = tab !== 'notes';
    if (!$('ppl-buttons').hidden) renderButtons();
    if (tab === 'notes') { for (const audio of steps.querySelectorAll('audio')) audio.pause(); renderNotes(); }
  }

  const TEXT = {
    say: ['What the bot says', 'Welcome in, {user}!'],
    timeout: ['Reason (they can see it on Twitch; leave empty for none)', 'Spoilers'],
    note: ['The note', 'Warned about spoilers'],
  };
  const steps = $('btn-steps');
  function numberSteps() {
    [...steps.children].forEach((box, i) => {
      const timeout = box.elements.action.querySelector('[value="timeout"]');
      timeout.disabled = box !== steps.lastElementChild;
      box.elements.action.querySelector('[value="spotlight"]').disabled = !state.spotlight ||
        [...steps.children].some(other => other !== box && other.elements.action.value === 'spotlight');
      box.querySelector('legend').textContent = `Action ${i + 1}`;
      box.querySelector('.remove-step').hidden = steps.children.length === 1;
    });
    $('btn-add').disabled = steps.children.length >= state.limits.steps;
  }
  function stopPreview(container = steps) {
    for (const preview of container.querySelectorAll('audio')) {
      preview.pause();
      if (preview.src.startsWith('blob:')) URL.revokeObjectURL(preview.src);
      preview.removeAttribute('src');
      preview.hidden = true;
    }
  }

  const soundLimit = () => `${state.limits.soundBytes / 1048576} MiB`;
  const soundSizeError = () => `Choose a sound file up to ${soundLimit()}.`;

  // Let the media element check the format without decoding the whole track into RAM.
  async function checkAudio(file) {
    if (file.size > state.limits.soundBytes) throw new Error(soundSizeError());
    const player = new Audio();
    const url = URL.createObjectURL(file);
    try {
      await new Promise((resolve, reject) => {
        player.preload = 'metadata';
        player.onloadedmetadata = resolve;
        player.onerror = () => reject(new Error('This file couldn’t be played. Try an MP3 or WAV file.'));
        player.src = url;
      });
    } finally {
      player.removeAttribute('src');
      player.load();
      URL.revokeObjectURL(url);
    }
  }

  function addStep(step = {}) {
    const box = $('btn-step').content.firstElementChild.cloneNode(true);
    const f = box.elements;
    f.counterId.replaceChildren(...state.counters.map((c) => new Option(c.name, c.id)));
    f.commandId.replaceChildren(new Option(state.commands.length ? 'Choose a command' : 'No enabled Twitch commands', ''),
      ...state.commands.map((c) => new Option(c.trigger, c.id)));
    if (step.counterId) f.counterId.value = step.counterId;
    if (step.commandId) f.commandId.value = step.commandId;
    f.action.value = step.action || 'say';
    f.text.value = step.text || '';
    f.by.value = String(step.by || 1);
    const len = lengthOf(step.seconds || 600);
    f.howLong.value = len.n;
    f.unit.value = String(len.size);
    box.querySelector('[data-sound-limit]').textContent = `(up to ${soundLimit()})`;
    f.sourceUrl.value = location.origin + '/stage.html?only=message';
    const copy = box.querySelector('.copy-spotlight');
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(f.sourceUrl.value);
        copy.textContent = 'Copied';
        setTimeout(() => { copy.textContent = 'Copy link'; }, 1500);
      } catch { f.sourceUrl.select(); }
    };
    if (step.action === 'spotlight') {
      f.duration.value = step.seconds;
      f.sound.value = step.sound;
    }
    function updatePreview() {
      stopPreview(box);
      if ($('ppl-error').textContent === soundSizeError()) showError('');
      if (box.querySelector('.custom-sound').hidden) return;
      const preview = box.querySelector('audio');
      const file = f.clip.files[0];
      const saved = stepsOf(editing).find(s => s.soundId);
      if (file && file.size > state.limits.soundBytes) {
        showError(soundSizeError());
        return;
      }
      if (file) preview.src = URL.createObjectURL(file);
      else if (saved) preview.src = '/api/people/sound?id=' + encodeURIComponent(saved.soundId);
      else return;
      preview.hidden = false;
    }
    function sync() {
      const action = f.action.value;
      for (const n of box.querySelectorAll('[data-for]')) n.hidden = !n.dataset.for.split(' ').includes(action);
      f.duration.disabled = action !== 'spotlight';
      box.querySelector('.custom-sound').hidden = action !== 'spotlight' || f.sound.value !== 'custom';
      updatePreview();
      f.commandId.required = action === 'command';
      f.howLong.disabled = action !== 'timeout';
      box.querySelector('[data-empty]').hidden = action !== 'counter' || state.counters.length > 0;
      if (TEXT[action]) {
        box.querySelector('[data-label]').textContent = TEXT[action][0];
        f.text.placeholder = TEXT[action][1];
      }
    }
    f.clip.onchange = updatePreview;
    f.sound.onchange = sync;
    f.action.onchange = () => {
      // A private note must never become a public reply by changing the action.
      f.text.value = '';
      sync();
      numberSteps();
    };
    for (const [token, what] of [...VARS, ...state.counters.map((c) => [`{${c.name}}`, `the counter ${c.name}`])]) {
      const chip = button(token, () => {
        f.text.setRangeText(token, f.text.selectionStart, f.text.selectionEnd, 'end');
        f.text.focus();
      }, 'chip');
      chip.title = `Insert ${what}`;
      box.querySelector('[data-vars]').append(chip);
    }
    box.querySelector('.remove-step').onclick = () => { stopPreview(box); box.remove(); numberSteps(); };
    const last = steps.lastElementChild;
    if (last?.elements.action.value === 'timeout') last.before(box);
    else steps.append(box);
    sync();
    numberSteps();
    f.action.focus();
  }
  $('btn-add').onclick = () => addStep();
  function openForm(b) {
    editing = b;
    showError('');
    form.label.value = b.label || '';
    stopPreview();
    steps.replaceChildren();
    stepsOf(b).forEach(addStep);
    render();
    form.label.focus();
  }
  dlg.addEventListener('close', () => { editing = null; stopPreview(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const current = editing;
    const save = form.querySelector('.primary');
    if (save.disabled || !current) return;
    const spot = [...steps.children].find(box => box.elements.action.value === 'spotlight');
    const file = spot?.elements.sound.value === 'custom' ? spot.elements.clip.files[0] : undefined;
    const [first, ...more] = [...steps.children].map(({ elements: f }) => ({
      action: f.action.value,
      text: f.text.value,
      sound: f.sound.value,
      audioType: f.action.value === 'spotlight' ? file?.type : undefined,
      seconds: f.action.value === 'spotlight' ? Number(f.duration.value) : Number(f.howLong.value) * Number(f.unit.value),
      counterId: f.counterId.value,
      commandId: f.commandId.value,
      by: Number(f.by.value),
    }));
    const body = { id: current.id, label: form.label.value, ...first, more };
    save.disabled = true;
    try {
      if (file) await checkAudio(file);
      if (editing !== current || (file && (!steps.contains(spot) || file !== spot.elements.clip.files[0]))) return;
      await post('button', body, file);
      if (editing !== current) return;
      stopPreview();
      editing = null;
      showError('');
      render();
    } catch (err) {
      showError(err.message);
    } finally {
      save.disabled = false;
    }
  });
  $('btn-cancel').onclick = () => { stopPreview(); editing = null; showError(''); render(); };
  $('btn-new').onclick = () => openForm({});
  $('ppl-find').oninput = renderNotes;
  for (const b of dlg.querySelectorAll('.cmd-tabs button')) b.onclick = () => { tab = b.dataset.tab; showError(''); render(); };
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  openBtn.onclick = async () => {
    await load(); // counters may have been added since
    if (!state) return;
    render();
    dlg.showModal();
  };

  // ---------- keeping up to date ----------
  function apply(s) {
    state = s;
    notesOn = new Map((s?.people ?? []).map((p) => [keyOf(p), p]));
    for (const row of chat.querySelectorAll('.msg')) markRow(row);
    const row = strip.current();
    if (row) { fillStrip(row); strip.place(); }
    if (!s) closeCard();
    if (shown) renderCard();
    if (dlg.open) render();
  }
  const load = () => fetch('/api/people').then((r) => (r.ok ? r.json() : null)).then(apply).catch(() => {});
  load();
  window.addEventListener('zzb-event', (e) => {
    if (e.detail.type === 'people' || e.detail.type === 'profile') load();
    if (shown && e.detail.type === 'activity' && e.detail.kind in PAST) loadPast();
  });
})();
