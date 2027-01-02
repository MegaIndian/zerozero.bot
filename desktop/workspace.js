const $ = id => document.getElementById(id);
const { command, onState } = window.workspaces;

function edit(action) {
  const deleting = action === 'delete';
  const current = $('spaces').selectedOptions[0].text;
  $('question').textContent = deleting ? 'Delete “' + current + '” and its saved layout?' :
    action === 'rename' ? 'Rename workspace' : 'New workspace';
  $('name').hidden = deleting;
  $('name').required = !deleting;
  $('name').value = action === 'rename' ? current : '';
  $('confirm').textContent = deleting ? 'Delete' : 'Save';
  $('edit').returnValue = '';
  $('edit').onclose = () => {
    if ($('edit').returnValue === 'ok') command(action, $('name').value);
  };
  $('edit').showModal();
  if (!deleting) $('name').select();
}

$('name').onkeydown = event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    $('confirm').click();
  }
};
for (const id of ['create', 'rename', 'delete']) $(id).onclick = () => edit(id);
for (const id of ['prepare', 'restore', 'capture', 'pick', 'chat', 'cleanup']) $(id).onclick = () => command(id);
$('shortcut').onclick = () => command('shortcut', $('combo').value.trim());
$('clear').onclick = () => command('shortcut', '');
$('spaces').onchange = () => command('select', $('spaces').value);

function row(item, result, launchOnly) {
  const { id, name } = item;
  const line = document.createElement('div');
  line.className = 'row';
  const title = document.createElement('div');
  title.className = 'item';
  const status = document.createElement('small');
  status.textContent = result || (item.state ? 'Saved · ' + item.state : 'No layout saved');
  title.append(name, status);
  const mode = document.createElement('select');
  mode.ariaLabel = name + ' behavior';
  mode.add(new Option('Restore layout', 'layout'));
  mode.add(new Option('Launch only', 'launch'));
  mode.add(new Option('Minimize', 'minimize'));
  mode.disabled = launchOnly && !item.chat;
  mode.value = mode.disabled ? 'launch' : item.mode;
  mode.onchange = () => command('mode', { id, mode: mode.value });
  const delay = document.createElement('input');
  Object.assign(delay, { type: 'number', min: 0, max: 60, value: item.delay, ariaLabel: name + ' delay in seconds' });
  delay.onchange = () => command('delay', { id, delay: delay.valueAsNumber });
  const remove = document.createElement('button');
  remove.textContent = 'Remove';
  remove.ariaLabel = 'Remove ' + name;
  remove.onclick = () => command('remove', { id });
  line.append(title, mode, delay, 'sec', remove);
  return line;
}

onState(s => {
  if (s.hint) $('items').previousElementSibling.textContent = s.hint;
  $('cleanup').parentElement.hidden = !s.cleanup;
  $('controls').disabled = s.busy;
  $('spaces').replaceChildren(...s.spaces.map(w => new Option(w.name, w.id, false, w.id === s.active)));
  $('delete').disabled = s.spaces.length < 2;
  $('items').replaceChildren(...s.items.map(i => row(i, s.results[i.id], s.launchOnly)));
  $('chat').disabled = s.items.some(i => i.chat);
  $('cleanup').disabled = !s.items.some(i => i.owned);
  $('combo').value = s.shortcut;
  $('key-note').textContent = s.keyNote;
  $('note').textContent = s.note || 'Restore only moves windows that are already open.';
});
