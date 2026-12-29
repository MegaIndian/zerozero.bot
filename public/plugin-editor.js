// Plugins are data. Never execute imported files or treat their values as HTML.
(() => {
  const params = new URLSearchParams(location.search);
  if (['overlay', 'chat', 'popout'].some(key => params.has(key))) return;
  const open = document.getElementById('open-plugins');
  const make = (tag, text = '', className = '') => {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };
  function button(text, action, className) {
    const b = make('button', text, className);
    b.onclick = async () => {
      error.textContent = '';
      try { await action(); } catch (e) { error.textContent = e.message; }
    };
    return b;
  }

  const dialog = make('dialog');
  dialog.id = 'plugin-editor';
  dialog.setAttribute('aria-labelledby', 'plugin-heading');
  const head = make('div', '', 'dlg-head');
  const title = make('h2', 'Plugins');
  title.id = 'plugin-heading';
  head.append(title, button('Close', () => dialog.close()));
  const body = make('div');
  const error = make('div');
  error.setAttribute('role', 'alert');
  dialog.append(head, body, error);
  document.body.append(dialog);

  let state;
  async function request(change) {
    body.inert = true;
    try {
      const res = await fetch('/api/plugins', change && {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile: state.profile, revision: state.revision, ...change }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Could not load plugins. Reopen Plugins to try again.');
      state = data;
      window.applyPlugins(data);
      list();
    } finally {
      body.inert = false;
    }
  }

  // Keep the full reply visible, even when it is too long for a native prompt.
  function review(change, note, label, details) {
    const confirm = make('dialog', '', 'plugin-review');
    const actions = make('div', '', 'row');
    const cancel = button('Cancel', () => confirm.close());
    cancel.autofocus = true;
    actions.append(cancel, button(label, () => {
      confirm.close();
      return request(change);
    }, change.action === 'remove' ? 'danger' : 'primary'));
    confirm.append(make('h2', note), make('pre', details), actions);
    confirm.onclose = () => confirm.remove();
    document.body.append(confirm);
    confirm.showModal();
  }

  function update(change, manifest) {
    if (change.enabled && manifest?.event) {
      review(change, 'Allow matching chat to trigger plugin.'+manifest.event.name+'?', 'Enable effects',
        'Matching external automations can play sounds and show stream alerts.'+
        (manifest.command ? ' This plugin can also reply in Twitch chat.' : '')+'\n'+JSON.stringify(manifest,null,2));
    } else if (change.enabled && manifest?.command) {
      review(change, 'Allow this command to reply in Twitch chat?', 'Allow replies',
        JSON.stringify({ permission: 'everyone', cooldownSeconds: 5, ...manifest.command }, null, 2));
    } else {
      return request(change);
    }
  }

  const starter = {
    version: 1, name: 'Question tracker', match: { contains: '?' },
    style: { accent: '#4285ff', label: 'Question' },
    widget: { title: 'Questions', metric: 'matches' },
  };

  function download(manifest) {
    const file = make('a');
    file.href = URL.createObjectURL(new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' }));
    file.download = 'plugin-' + manifest.name.replace(/[^a-z0-9_-]+/gi, '-').slice(0, 64) + '.json';
    file.click();
    setTimeout(() => URL.revokeObjectURL(file.href), 1000);
  }

  function list() {
    title.textContent = 'Plugins';
    const file = make('input');
    file.type = 'file';
    file.accept = '.json,application/json';
    file.hidden = true;
    file.onchange = async () => {
      const source = file.files[0];
      if (!source) return;
      file.value = '';
      try {
        if (source.size > 65536) throw new Error('Choose a JSON file smaller than 64 KB.');
        edit(JSON.parse(await source.text()), null, true);
      } catch (e) { error.textContent = e.message; }
    };
    const tools = make('div', '', 'plugin-actions');
    tools.append(button('New plugin', () => edit(starter), 'primary'), button('Import JSON', () => file.click()), file);
    if (window.openPackageLibrary) tools.append(button('Community packages', () => window.openPackageLibrary(() => request())));
    const library = make('details');
    library.append(make('summary','Plugin library · review a starter'));
    for (const preset of [starter,
      {version:1,name:'Clip requests',match:{contains:'!clip'},event:{name:'clip-request'},widget:{title:'Clip requests',metric:'matches'}},
      {version:1,name:'Last moderator',match:{badge:'Mod'},widget:{title:'Latest moderator',metric:'latest'}},
      {version:1,name:'Team blue',match:{contains:'!blue'},style:{label:'Blue',accent:'#3892ff'},widget:{title:'Blue votes',metric:'matches'}},
      {version:1,name:'Team red',match:{contains:'!red'},style:{label:'Red',accent:'#ff4545'},widget:{title:'Red votes',metric:'matches'}},
      {version:1,name:'Scene monitor',widget:{title:'Current scene',metric:'obs'}},
    ]) library.append(button(preset.name,()=>edit(preset)));
    body.replaceChildren(tools,library);
    if (!state.plugins.length) body.append(make('p', 'Start with a question tracker or import a plugin. New plugins stay disabled until you enable them.'));
    for (const plugin of state.plugins) {
      const { id, enabled, manifest } = plugin;
      const row = make('div', '', 'plugin-item');
      const info = make('div');
      const features = [enabled ? 'On' : 'Off', manifest.style && 'Chat', manifest.widget && 'Widget', manifest.command?.trigger,manifest.event && 'Event · plugin.'+manifest.event.name];
      info.append(make('strong', manifest.name), make('small', features.filter(Boolean).join(' · ')));
      row.append(info,
        button(enabled ? 'Disable' : 'Enable', () => update({ action: 'toggle', id, enabled: !enabled }, manifest)),
        button('Edit', () => edit(manifest, plugin)),
        button('Export', () => download(manifest)),
        button('Remove', () => review({ action: 'remove', id }, 'Remove this plugin from this profile?', 'Remove', manifest.name), 'danger'));
      body.append(row);
    }
  }

  function edit(initial, plugin, raw = false) {
    title.textContent = plugin ? 'Edit plugin' : 'New plugin';
    const editor = make('div', '', 'plugin-fields');
    const source = make('textarea');
    source.spellcheck = false;
    source.setAttribute('aria-label', 'Plugin JSON');
    source.value = JSON.stringify(initial, null, 2);
    let read = () => JSON.parse(source.value);

    function fields() {
      const draft = read();
      if (!draft || draft.version !== 1 || Array.isArray(draft)) throw new Error('Use a version 1 plugin.');
      editor.replaceChildren();
      const inputs = [];
      function field(section, key, caption, options) {
        const label = make('label', caption);
        const control = make(options ? 'select' : 'input');
        if (options) {
          const defaults = { platform: 'Both platforms', permission: 'Everyone (default)', metric: 'No widget' };
          control.add(new Option(defaults[key], ''));
          for (const value of options) control.add(new Option(value, value));
        }
        const original = section ? draft[section]?.[key] : draft[key];
        if (options && original != null && !options.includes(original)) throw new Error('Check ' + key + ' in the JSON.');
        if (original != null) control.value = String(original);
        if (key === 'cooldownSeconds') Object.assign(control, { type: 'number', min: 0, max: 3600, placeholder: '5' });
        else if (!options) control.maxLength = {
          name: section === 'event' ? 45 : 60, contains: 100, badge: 30, accent: 7, label: 24, title: 50, trigger: 30, response: 500,
        }[key];
        label.append(control);
        editor.append(label);
        inputs.push(next => {
          const value = control.value;
          if (!section) next[key] = value;
          else if (value) (next[section] ??= {})[key] = key === 'cooldownSeconds' ? Number(value) : value;
          else if (next[section]) {
            delete next[section][key];
            if (!Object.keys(next[section]).length) delete next[section];
          }
        });
      }
      field('', 'name', 'Plugin name');
      editor.append(make('strong', 'Chat filters for styling and message widgets'));
      field('match', 'platform', 'Platform', ['twitch', 'youtube', 'kick', 'tiktok']);
      field('match', 'contains', 'Text contains');
      field('match', 'badge', 'Badge');
      field('event','name','Optional event name · use plugin.NAME in an External automation');
      editor.append(make('strong', 'Chat appearance'));
      field('style', 'accent', 'Accent (#rrggbb)');
      field('style', 'label', 'Label');
      editor.append(make('strong', 'Desk widget'));
      field('widget', 'title', 'Widget title');
      field('widget', 'metric', 'Show', ['matches', 'latest', 'viewers', 'obs']);
      editor.append(make('strong', 'Chat command · independent of filters'));
      field('command', 'trigger', 'Command (e.g. !hello)');
      field('command', 'response', 'Reply (e.g. Hi {user}!)');
      field('command', 'permission', 'Who can use it', ['everyone', 'mods', 'subs', 'streamer']);
      field('command', 'cooldownSeconds', 'Cooldown in seconds');
      read = () => {
        const next = structuredClone(draft);
        for (const apply of inputs) apply(next);
        return next;
      };
    }

    const mode = button('', () => {
      if (raw) fields();
      else {
        source.value = JSON.stringify(read(), null, 2);
        read = () => JSON.parse(source.value);
      }
      raw = !raw;
      display();
    });
    function display() {
      source.hidden = !raw;
      editor.hidden = raw;
      mode.textContent = raw ? 'Use form' : 'Edit JSON';
    }
    if (!raw) fields();
    display();
    const actions = make('div', '', 'plugin-actions');
    actions.append(mode, button('Cancel', list), button(plugin?.enabled ? 'Save changes' : 'Save disabled', () => {
      const manifest = read();
      return update({ action: 'save', id: plugin?.id, enabled: !!plugin?.enabled, manifest }, manifest);
    }, 'primary'));
    const permissions = [initial?.command && 'respond to chat',initial?.widget && 'display a widget',
      initial?.style && 'style messages',initial?.event && 'trigger matching automations'].filter(Boolean);
    body.replaceChildren(make('p', 'Permissions · '+(permissions.join(', ') || 'None')+'. Save disabled and review before enabling.'), editor, source, actions);
    dialog.scrollTop = 0;
  }

  open.onclick = async () => {
    title.textContent = 'Plugins';
    error.textContent = '';
    body.replaceChildren();
    dialog.showModal();
    try { await request(); } catch (e) { error.textContent = e.message; }
  };
})();
