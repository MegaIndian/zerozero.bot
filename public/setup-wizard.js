import { convertExport, maxBytes, review } from './migration.js';

async function api(path, body) {
  const response = await fetch('/api/' + path, { cache: 'no-store', ...(body && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }) });
  const data = await response.json();
  if (!response.ok || data.error) throw new Error(data.error || 'Reopen setup and try again.');
  return data;
}

const on = (state, id) => state.features.some(f => f.id === id && f.on);
async function inventory(profile) {
  const state = await api('migration');
  if (state.profile !== profile) throw new Error('The profile changed. Reopen setup.');
  return state;
}

// Never send the export, source IDs or selected files to the server.
export async function saveSelection(profile, rows, revision) {
  const result = await api('migration', { profile, rows, revision }).catch(err => {
    if (err instanceof TypeError || err instanceof SyntaxError)
      throw new Error('Could not confirm the import. Reconnect and preview again to check what was saved.');
    throw err;
  });
  if (result.saved !== rows.length) throw new Error('Could not confirm the import. Preview again to check what was saved.');
}

function el(tag, text = '', css = '') {
  return Object.assign(document.createElement(tag), { textContent: text, className: css });
}

export async function openSetup(first = false) {
  if (document.getElementById('migration')) return;
  const dialog = el('dialog');
  dialog.id = 'migration';
  dialog.setAttribute('aria-labelledby', 'migration-title');
  const title = el('h2');
  title.id = 'migration-title';
  title.tabIndex = -1;
  const context = el('small');
  const content = el('div');
  const error = el('p', '', 'error');
  error.setAttribute('role', 'alert');
  const status = el('p', '', 'hint');
  status.setAttribute('role', 'status');
  const footer = el('div', '', 'row');
  let busy = false;
  let profile, key;
  function button(text, action, css = '') {
    const b = el('button', text, css);
    b.type = 'button';
    b.onclick = async () => {
      if (busy) return;
      busy = content.inert = footer.inert = true;
      error.textContent = '';
      try { await action(); }
      catch (err) { error.textContent = err.message; }
      finally {
        busy = content.inert = footer.inert = false;
        status.textContent = '';
        if (dialog.open && !b.isConnected) title.focus();
      }
    };
    return b;
  }
  function finish(target) {
    dialog.close();
    dialog.remove();
    if (target) document.getElementById('open-' + target)?.click();
  }
  const close = button('Close', () => finish());
  const header = el('div', '', 'dlg-head');
  header.append(context, close);
  dialog.append(header, title, content, status, error, footer);
  dialog.oncancel = e => { e.preventDefault(); if (!busy) finish(); };
  document.body.append(dialog);
  let state;
  try {
    state = await api('profiles');
    profile = state.active;
    key = 'zzb.setup.' + profile;
    if (first) {
      try { if (localStorage.getItem(key)) return finish(); } catch {}
    }
  } catch (err) {
    dialog.remove();
    throw err;
  }
  function page(step, heading, ...children) {
    context.textContent = state.label + '  /  ' + step;
    title.textContent = heading;
    content.replaceChildren(...children);
    footer.replaceChildren();
    dialog.scrollTop = 0;
    title.focus();
  }
  function start() {
    const fresh = button('Start fresh', () => finish('settings'), 'migration-choice');
    fresh.append(el('span', 'Choose your channels. Everything already saved stays in place.'));
    const move = button('Import from another bot', () => on(state, 'migration') ? choose() : optIn(), 'migration-choice');
    move.append(el('span', 'Bring over chat replies from Streamer.bot or SAMMI. Review every item before saving.'));
    page('Setup', 'Welcome to zerozero.bot', fresh, move,
      el('p', 'Come back anytime from Channels → Setup & import.', 'hint'));
  }
  function optIn() {
    page('Setup', 'Turn on imports for this profile?',
      el('p', 'You can switch imports off again in Profile → Features. Your channels and other features stay as they are.'));
    footer.append(button('Back', start), button('Turn on imports', async () => {
      state = await api('profiles/feature', { profile, feature: 'migration', on: true });
      choose();
    }, 'primary'));
  }
  function choose() {
    const file = el('input');
    file.type = 'file';
    file.accept = '.sb,.txt,.json,.sammideck,.sammibutton';
    const paste = el('textarea');
    paste.rows = 4;
    paste.spellcheck = false;
    paste.placeholder = 'Paste an export code or JSON';
    file.onchange = () => { if (file.files.length) paste.value = ''; };
    paste.oninput = () => { file.value = ''; };
    const pick = el('label', 'Export file');
    pick.append(file);
    const clipboard = el('label', 'Or paste from the clipboard');
    clipboard.append(paste);
    page('1 of 2', 'Choose your export',
      el('p', 'In Streamer.bot, export actions together with their commands. In SAMMI, right-click a deck for Copy Deck or a button for Export JSON.'),
      pick, clipboard, el('p', 'Read locally · 8 MB unpacked · 500 items. Your original bot stays untouched.', 'hint'));
    footer.append(button('Back', start), button('Preview import', async () => {
      const source = file.files[0];
      if (source?.size > maxBytes || paste.value.length > maxBytes) throw new Error('Choose an export under 8 MB.');
      let input = paste.value;
      if (source) {
        try { input = new TextDecoder('utf-8', { fatal: true }).decode(await source.arrayBuffer()); }
        catch { throw new Error('Could not read this file. Choose a UTF-8 export or paste the text.'); }
      }
      const result = await convertExport(input);
      show(result, await inventory(profile));
    }, 'primary'));
  }
  function show(result, current, previous) {
    const rows = review(result.rows, current);
    const conflicts = rows.filter(r => r.conflict).length;
    const ready = rows.filter(r => !r.reason);
    const selected = new Set(ready.filter(row => !previous || previous.has(row)));
    const list = el('div', '', 'migration-list');
    const save = button('', async () => {
      status.textContent = 'Saving the selection together…';
      await saveSelection(profile, [...selected], current.revision);
      page('Complete', selected.size + ' saved and switched off',
        el('p', 'Check each reply and its permissions before turning it on. Connect your channels when ready.'));
      if ([...selected].some(r => r.command)) footer.append(button('Review commands', () => finish('commands')));
      if ([...selected].some(r => r.draft)) footer.append(button('Review automations', () => finish('automations')));
      footer.append(button('Channels', () => finish('settings'), 'primary'));
    }, 'primary');
    function count() {
      save.disabled = !selected.size;
      save.textContent = selected.size ? 'Import selected (' + selected.size + ')' : 'Select items to import';
    }
    for (const row of rows) {
      const item = el(row.reason ? 'div' : 'label', '', 'migration-item');
      if (!row.reason) {
        const check = el('input');
        check.type = 'checkbox';
        check.checked = selected.has(row);
        check.onchange = () => { check.checked ? selected.add(row) : selected.delete(row); count(); };
        item.append(check);
      }
      const details = el('div');
      const kind = row.reason ? (row.conflict ? 'Conflict' : 'Skipped') : row.command ? row.command.trigger : 'Manual draft';
      details.append(el('strong', kind + ' · ' + row.name),
        el('span', row.reason || row.command?.response || row.draft.steps[0].text));
      if (row.command) details.append(el('small', 'Twitch · Everyone · ' + row.command.cooldownSeconds + 's cooldown'));
      item.append(details);
      list.append(item);
    }
    page('2 of 2 · ' + result.source, ready.length + ' ready · ' + conflicts + ' conflicts · ' +
      (rows.length - ready.length - conflicts) + ' skipped',
      el('p', 'Commands reply in Twitch chat. Manual automations prepare a draft for you to send. All imports start off.'),
      list);
    if (!rows.length) content.append(el('p', 'No actions or buttons found. Try another export.'));
    count();
    footer.append(button('Back', choose),
      button('Preview again', async () => show(result, await inventory(profile), selected)), save);
  }
  start();
  dialog.showModal();
  try { localStorage.setItem(key, 'seen'); } catch {}
}
