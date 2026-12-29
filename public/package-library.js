// Local, portable JSON only. Never follow addresses or run code from files.
// Keep the catalog separate from account state, invites, history and live values.
(() => {
  const params = new URLSearchParams(location.search);
  if (['overlay', 'chat', 'popout'].some(key => params.has(key))) return;
  const format = 'zerozero.package';
  const maxBytes = 12 * 1024 * 1024;
  const labels = { plugin: 'Plugin', automation: 'Automation', alert: 'Alert', text: 'Text box', sound: 'Sound', deck: 'Deck template' };
  const clipId = /^clip-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
  const audioTypes = ['audio/ogg', 'audio/wav', 'audio/x-wav', 'audio/mpeg'];
  const platforms = ['twitch', 'youtube', 'kick', 'tiktok'];
  const invalid = message => { throw new Error(message || 'Invalid package. Choose a zerozero.bot package JSON file.'); };
  function fields(value, keys) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.split(' ').includes(key)))
      invalid('Unsupported fields in the package. Export a new copy in Community packages.');
  }
  function line(value, max = 300, empty = false) {
    if (typeof value !== 'string' || value.length > max || (!empty && !value.trim()) || /[\x00-\x1F\u202A-\u202E\u2066-\u2069]/.test(value)) invalid();
    // Block common accidental leaks. The owner still reviews all literal text.
    const credentials = /\b(?:bearer\s+\S+|oauth:|sk-[\w-]{12,}|gh[pousr]_\w{10,}|eyJ[\w-]+\.[\w.-]+|(?:access[_-]?token|api[_-]?key|password|secret|token|code)\s*[:=])/i;
    const links = /\b(?:[a-z]:[\\/]|file:|javascript:|data:|https?:\/\/\S*(?:@|\/#|\.trycloudflare\.com|\/webhooks?\/|[?#]))|\/(?:Users|home)\/|[\w.+-]+@[\w.-]+\.\w{2,}/i;
    if (credentials.test(value) || links.test(value))
      invalid('A selection looks like private data, a local path or an access link. Remove it before sharing.');
  }
  function integer(value, min, max) {
    if (!Number.isInteger(value) || value < min || value > max) invalid();
  }
  function one(value, choices) {
    if (!choices.includes(value)) invalid();
  }
  function plugin(p) {
    fields(p, 'version name match style widget event command');
    if (p.version !== 1 || !(p.style || p.widget || p.event || p.command)) invalid();
    if (p.match !== undefined) {
      fields(p.match, 'platform badge contains');
      if (p.match.platform !== undefined) one(p.match.platform, platforms);
      if (p.match.badge !== undefined) line(p.match.badge, 30);
      if (p.match.contains !== undefined) line(p.match.contains, 100);
    }
    if (p.style !== undefined) {
      fields(p.style, 'label accent');
      if (!p.style.label && !p.style.accent) invalid();
      if (p.style.label !== undefined) line(p.style.label, 24);
      if (p.style.accent !== undefined && (typeof p.style.accent !== 'string' || !/^#[0-9a-f]{6}$/i.test(p.style.accent))) invalid();
    }
    if (p.widget !== undefined) {
      fields(p.widget, 'title metric');
      line(p.widget.title, 50);
      one(p.widget.metric, ['matches', 'latest', 'viewers', 'obs']);
    }
    if (p.command !== undefined) {
      fields(p.command, 'trigger response permission cooldownSeconds');
      line(p.command.trigger, 30);
      if (!/^![\p{L}\p{N}_-]+$/u.test(p.command.trigger)) invalid();
      line(p.command.response, 500);
      if (p.command.permission !== undefined) one(p.command.permission, ['everyone', 'mods', 'subs', 'streamer']);
      if (p.command.cooldownSeconds !== undefined) integer(p.command.cooldownSeconds, 0, 3600);
    }
    if (p.event !== undefined) {
      fields(p.event, 'name');
      line(p.event.name, 45);
      if (!/^[a-z0-9_-]+$/i.test(p.event.name)) invalid();
    }
  }
  function walk(list, visit, depth = 0) {
    if (!Array.isArray(list) || list.length > 20 || (list.length && depth > 3)) invalid();
    for (const s of list) {
      visit(s);
      if (s.type === 'repeat') walk(s.steps, visit, depth + 1);
      if (s.type === 'branch') {
        walk(s.then, visit, depth + 1);
        if (s.else !== undefined) walk(s.else, visit, depth + 1);
      }
    }
  }
  function automation(a, clips) {
    fields(a, 'name queue scope cooldownSeconds trigger steps');
    fields(a.trigger, 'type platform value');
    one(a.trigger.type, ['manual', 'chat', 'mention', 'command', 'follow', 'sub', 'resub', 'gift', 'raid', 'bits', 'superchat', 'member', 'reward', 'obs', 'timer', 'external']);
    if (a.trigger.platform !== undefined) one(a.trigger.platform, platforms);
    if (a.trigger.value !== undefined) line(a.trigger.value, 100, true);
    if (a.queue !== undefined) one(a.queue, ['main', 'alerts', 'music', 'background']);
    if (a.scope !== undefined) one(a.scope, ['profile', 'viewer']);
    if (a.cooldownSeconds !== undefined) integer(a.cooldownSeconds, 0, 86400);
    let count = 0;
    walk(a.steps, s => {
      if (++count > 20) invalid();
      switch (s?.type) {
        case 'notify': case 'alert': case 'draft': case 'moderators': fields(s, 'type text'); line(s.text); break;
        case 'sound':
          fields(s, 'type sound');
          line(s.sound, 70);
          if (!clips.has(s.sound)) {
            if (s.sound.startsWith('shared:')) invalid('Include the sound named ' + s.sound.slice(7) + ' with this automation.');
            one(s.sound, ['chime', 'pop', 'bell', 'success']);
          }
          break;
        case 'wait': fields(s, 'type ms'); integer(s.ms, 0, 10000); break;
        case 'repeat': fields(s, 'type steps count'); integer(s.count, 1, 10); break;
        case 'if': case 'branch':
          fields(s, s.type === 'if' ? 'type key op value' : 'type key op value then else');
          line(s.key, 32); line(s.value, 300, true);
          one(s.op, ['eq', 'contains', 'gte', 'lte', 'ne']);
          break;
        case 'set': case 'append': case 'add': case 'multiply': case 'put': case 'push':
          fields(s, s.type === 'put' ? 'type key field value' : 'type key value');
          line(s.key, 32);
          if (s.type === 'put') line(s.field, 32);
          if (!(['add', 'multiply'].includes(s.type) && Number.isFinite(s.value))) line(s.value, 300, true);
          break;
        default: invalid('Unsupported automation step.');
      }
    });
    if (!count) invalid();
  }
  function validate(pack) {
    fields(pack, 'format version items');
    if (pack.format !== format || pack.version !== 1 || !Array.isArray(pack.items) || !pack.items.length || pack.items.length > 50) invalid();
    const names = new Set(), clips = new Set();
    for (const item of pack.items) {
      fields(item, 'kind data');
      const { kind, data } = item;
      one(kind, Object.keys(labels));
      line(data?.name, kind === 'deck' ? 50 : ['alert','text'].includes(kind) ? 40 : 60);
      const key = kind + ':' + data.name.trim().toLowerCase();
      if (names.has(key)) invalid('Choose items with distinct names within each category.');
      names.add(key);
      if (kind === 'sound') {
        fields(data, 'name mime content');
        line(data.name, 50);
        one(data.mime, audioTypes);
        if (typeof data.content !== 'string' || !data.content.length || data.content.length > 1400000 ||
            data.content.length % 4 || !/^[a-z0-9+/]+={0,2}$/i.test(data.content)) invalid('Invalid sound data.');
        const h = atob(data.content.slice(0, 16));
        if (data.mime === 'audio/ogg' ? !h.startsWith('OggS') : data.mime === 'audio/mpeg' ?
          !(h.startsWith('ID3') || (h.charCodeAt(0) === 255 && (h.charCodeAt(1) & 224) === 224)) :
          !(h.startsWith('RIFF') && h.slice(8, 12) === 'WAVE')) invalid('Sound format does not match its data.');
        clips.add('shared:' + data.name);
      } else if (kind === 'deck') {
        fields(data, 'name buttons');
        if (!Array.isArray(data.buttons) || !data.buttons.length || data.buttons.length > 100) invalid();
        for (const control of data.buttons) {
          fields(control, 'type label');
          one(control.type, ['action', 'count', 'signal', 'sound', 'inbox', 'alerts']);
          line(control.label, 100);
        }
      } else if (kind === 'plugin') plugin(data);
      else if (kind === 'text' || kind === 'alert') {
        line(data.color, 20);
        if (!/^(#[0-9a-f]{3}|#[0-9a-f]{6}|[a-z]{3,20})$/i.test(data.color)) invalid();
        if (kind === 'text') {
          fields(data, 'name text color position fontSize background');
          line(data.text);
          integer(data.fontSize, 12, 160);
          one(data.background, ['dark', 'light', 'accent', 'none']);
          one(data.position, ['top-left','top-center','top-right','middle-left','center','middle-right','bottom-left','bottom-center','bottom-right']);
        } else {
          fields(data, 'name color event platforms minAmount durationSeconds message emoji sound animation');
          line(data.message, 200); line(data.emoji, 8, true);
          integer(data.durationSeconds, 2, 30);
          if (!Number.isFinite(data.minAmount) || data.minAmount < 0 || !Array.isArray(data.platforms) || !data.platforms.length || data.platforms.length > 2) invalid();
          for (const p of data.platforms) one(p, ['twitch', 'youtube']);
          one(data.event, ['sub', 'resub', 'gift', 'bits', 'raid', 'superchat', 'member']);
          one(data.animation, ['pop', 'fade', 'slide']);
          one(data.sound, ['none', 'chime', 'bell', 'pop', 'fanfare']);
        }
      }
    }
    for (const { kind, data } of pack.items) if (kind === 'automation') automation(data, clips);
    return pack;
  }

  async function api(path, body) {
    const result = await fetch('/api/' + path, { cache: 'no-store', ...(body && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }) });
    if (!result.ok) {
      const info = await result.json().catch(() => null);
      invalid(info?.error || 'Enable the corresponding feature in this profile.');
    }
    return result.json();
  }
  function cleanDeck(t, controls) {
    const buttons = t.ids.map(id => {
      if (id.startsWith('twitch:')) invalid('Twitch permissions are local to one sign-in. Make a template without Twitch controls for sharing.');
      const c = controls.find(c => c.id === id);
      if (!c) invalid('A saved deck control is unavailable. Check enabled actions and counters.');
      return { type: id.split(':')[0], label: c.label };
    });
    return { name: t.name, buttons };
  }
  function bindDeck(data, controls) {
    return data.buttons.map(b => {
      const found = controls.filter(c => c.id.split(':')[0] === b.type && c.label === b.label);
      if (found.length !== 1) invalid('Deck control unavailable or ambiguous · ' + b.label + '. Review and enable the matching local control before importing this template.');
      return found[0].id;
    });
  }
  const definitions = list => list.map(({ id, enabled, ...data }) => data);
  async function catalog() {
    const request = async path => api(path).catch(() => null);
    const [plugins, flows, setup, sounds, decks] = await Promise.all([
      api('plugins'), request('automations'), request('onstream'), request('studio/sounds'), request('decks'),
    ]);
    const { profile } = plugins;
    if ([flows, sounds, decks].some(s => s && s.profile !== profile)) invalid('Reopen the library after switching profiles.');
    return {
      profile, pluginRevision: plugins.revision, automationRevision: flows?.revision,
      controls: decks?.controls.map(({ id, label }) => ({ id, label })),
      entries: {
        plugin: plugins.plugins.map(p => p.manifest),
        automation: flows && definitions(flows.actions),
        text: setup?.textBoxes && definitions(setup.textBoxes),
        alert: setup?.alerts && definitions(setup.alerts),
        sound: sounds?.sounds, deck: decks?.templates,
      },
    };
  }
  async function encodeSound({ id, name }) {
    if (!clipId.test(id)) invalid();
    const res = await fetch('/api/studio/audio/' + id, { cache: 'no-store' });
    if (!res.ok) invalid('Sound unavailable. Refresh the library.');
    const mime = res.headers.get('Content-Type');
    one(mime, audioTypes);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > 1048576) invalid('A sound exceeds 1 MiB.');
    let buffer = '';
    for (let i = 0; i < bytes.length; i += 8192) buffer += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return { name, mime, content: btoa(buffer) };
  }
  async function prepare(items, local) {
    const output = [];
    const selected = items.filter(i => i.kind === 'sound');
    if (selected.length > 12) invalid('Choose up to 12 sounds.');
    for (const { kind, data } of items) {
      if (kind === 'sound') output.push({ kind, data: await encodeSound(data) });
      else if (kind === 'deck') output.push({ kind, data: cleanDeck(data, local.controls) });
      else if (kind === 'automation') {
        const draft = structuredClone(data);
        walk(draft.steps, step => {
          if (step.type !== 'sound' || !clipId.test(step.sound)) return;
          const clip = selected.find(i => i.data.id === step.sound);
          if (!clip) invalid('Also select the sound used by ' + data.name + '.');
          step.sound = 'shared:' + clip.data.name;
        });
        output.push({ kind, data: draft });
      } else output.push({ kind, data });
    }
    const pack = validate({ format, version: 1, items: output });
    if (new Blob([JSON.stringify(pack)]).size > maxBytes) invalid('Select fewer items. Packages can be up to 12 MiB.');
    return pack;
  }

  function resolveClips(draft, ids) {
    const copy = structuredClone(draft);
    walk(copy.steps, step => {
      if (step.type !== 'sound' || !step.sound.startsWith('shared:')) return;
      const value = ids.get(step.sound.slice(7));
      if (!value) invalid('Include the sound used by ' + draft.name + '.');
      step.sound = value;
    });
    return copy;
  }
  async function install(items, local, active) {
    validate({ format, version: 1, items });
    const { profile, entries } = local;
    let { pluginRevision, automationRevision } = local;
    const counts = new Map();
    const ids = new Map();
    const guard = () => { if (!active()) invalid('Import stopped. Reopen Community packages to check completed items.'); };
    for (const { kind, data } of items) {
      if (!entries[kind]) invalid('Enable ' + labels[kind] + ' support and reopen the library.');
      const limit = kind === 'deck' ? 30 : kind === 'sound' ? 12 : 50;
      const total = (counts.get(kind) ?? entries[kind].length) + 1;
      if (total > limit) invalid('Too many items for ' + labels[kind] + '. Select fewer items.');
      counts.set(kind, total);
      if (entries[kind].some(entry => entry.name.trim().toLowerCase() === data.name.trim().toLowerCase()))
        invalid(labels[kind] + ' already exists · ' + data.name + '. Uncheck duplicates to continue.');
      if (kind === 'deck') bindDeck(data, local.controls);
      if (kind === 'sound') ids.set(data.name, 'clip-00000000-0000-0000-0000-000000000000');
    }
    // Use the engine's own validation before writing anything. It evaluates no steps.
    for (const { kind, data } of items) if (kind === 'automation') {
      guard();
      await api('automations', { action: 'validate', profile, revision: automationRevision, draft: resolveClips(data, ids) });
    }
    ids.clear();
    let completed = 0;
    try {
      for (const { kind, data } of [...items.filter(i => i.kind === 'sound'), ...items.filter(i => i.kind !== 'sound')]) {
        guard();
        if (kind === 'sound') {
          const reply = await api('studio/sounds', { action: 'upload', profile, name: data.name, mime: data.mime, data: data.content });
          const clip = reply.sounds.at(-1);
          if (!clip || clip.name !== data.name || !clipId.test(clip.id)) invalid('Could not confirm the uploaded sound.');
          ids.set(data.name, clip.id);
        } else if (kind === 'automation') {
          const reply = await api('automations', { profile, revision: automationRevision, action: 'save', draft: resolveClips(data, ids) });
          automationRevision = reply.revision;
        } else if (kind === 'plugin') {
          const reply = await api('plugins', { profile, revision: pluginRevision, action: 'save', manifest: data, enabled: false });
          pluginRevision = reply.revision;
        } else if (kind === 'deck') {
          await api('decks', { action: 'saveTemplate', createOnly: true, profile, name: data.name, ids: bindDeck(data, local.controls) });
        } else {
          await api('onstream/' + kind + '/save', { ...data, profile, enabled: false });
        }
        completed++;
      }
    } catch (error) {
      invalid('Imported ' + completed + ' of ' + items.length + '. Check the library before retrying. ' + error.message);
    }
  }

  function permissions({kind, data}) {
    const access = new Set();
    if (kind === 'plugin') {
      if (data.style) access.add('Style matching chat messages');
      if (data.widget) access.add('Display a ' + data.widget.metric + ' widget on the desk');
      if (data.command) access.add('Reply publicly to ' + data.command.trigger + ' in Twitch chat');
      if (data.event) access.add('Trigger matching automations from chat, potentially including sounds and alerts');
    } else if (kind === 'automation') {
      access.add('Respond to ' + data.trigger.type + ' events');
      walk(data.steps, s => {
        if (s.type === 'alert') access.add('Show public overlay alerts');
        if (s.type === 'sound') access.add('Play stream audio');
        if (s.type === 'notify') access.add('Display private notices');
        if (s.type === 'draft') access.add('Prepare chat messages for your review and manual send');
        if (s.type === 'moderators') access.add('Send notices to paired moderators with inbox access');
        if (['set','put','append','push','add','multiply'].includes(s.type))
          access.add(data.scope === 'viewer' ? 'Store per-viewer data locally' : 'Change saved automation variables');
      });
    } else if (kind === 'sound') access.add('Store audio on this computer without playing it');
    else if (kind === 'deck') {
      access.add('Save a template using named local controls. No link or access is granted.');
      if (data.buttons?.some(b => b.type === 'inbox')) access.add('This template includes moderator inbox access');
    }
    else if (kind === 'alert') access.add('Show live alerts' + (data.sound === 'none' ? '' : ' and play audio'));
    else access.add('Show public text on your stream');
    return [...access].join(' · ');
  }

  // Each viewer advances on their first valid answer. All three rules share
  // one queue, so duplicates and out-of-order answers cannot change a score.
  function orbitRound(round, answer) {
    const command = '!orbit' + round;
    const gate = (op, value) => ({type:'if', key:'orbitNext', op, value});
    const score = value => round === 1 ? {type:'set', key:'orbitScore', value:String(value)}
      : {type:'add', key:'orbitScore', value};
    return {kind:'automation', data:{
      name:'Orbit quiz · Round ' + round, scope:'viewer', queue:'background', trigger:{type:'command',value:command},
      steps:[
        ...(round === 1 ? [gate('ne','2'),gate('ne','3')] : [gate('eq',String(round))]),
        {type:'branch', key:'message', op:'eq', value:command + ' ' + answer, then:[score(1)],
          else:[{type:'if', key:'message', op:'eq', value:command + (answer === 'a' ? ' b' : ' a')}, score(0)]},
        {type:'set', key:'orbitNext', value:round === 3 ? 'finished' : String(round + 1)},
        {type:'notify', text:round === 3 ? 'Orbit quiz · {user} finished with {orbitScore}/3.'
          : 'Orbit quiz · {user} scored {orbitScore}/' + round + ' · next !orbit' + (round + 1)}
      ]
    }};
  }
  const starters = [
    { name: 'Question desk', items: [
      {kind:'plugin', data:{version:1,name:'Audience questions',match:{contains:'?'},widget:{title:'Audience questions',metric:'matches'},style:{label:'Q&A',accent:'#6ba4ff'}}},
      {kind:'automation', data:{name:'Count questions',trigger:{type:'chat',value:'?'},steps:[{type:'add',key:'questions',value:1}]}}
    ]},
    { name: 'Raid welcome', items: [
      {kind:'alert',data:{name:'Welcome party',event:'raid',platforms:['twitch'],minAmount:1,message:'Welcome, {user}!',durationSeconds:6,
        sound:'chime',animation:'slide',emoji:'🎉',color:'#4b88ff'}},
      {kind:'text',data:{name:'Most recent raid',text:'Latest raid · {last_raid}',color:'#ffffff',position:'top-right',fontSize:30,background:'dark'}}
    ]},
    { name:'Orbit quiz', description:'Import all five items. Enable the plugin and four automations, then run Host to review and send the questions. Each player needs a stable platform account ID. The first valid lowercase answer per round counts. Results appear privately. Start again after round three.',
      items:[
        {kind:'plugin', data:{version:1, name:'Orbit quiz · Player activity', match:{contains:'!orbit'},
          widget:{title:'Latest quiz chatter',metric:'latest'}, style:{label:'Orbit',accent:'#6699ff'}}},
        {kind:'automation', data:{name:'Orbit quiz · Host',trigger:{type:'manual'},steps:[
          {type:'draft',text:"Orbit quiz! Send !orbit1 a or !orbit1 b, then !orbit2 and !orbit3 in order. 1 Red planet? a Mars / b Venus. 2 Largest planet? a Saturn / b Jupiter. 3 Earth's star? a Sun / b Polaris."}
        ]}},
        orbitRound(1,'a'), orbitRound(2,'b'), orbitRound(3,'a')
      ]},
  ];
  const node = (tag, text = '', className = '') => Object.assign(document.createElement(tag), { textContent: text, className });
  window.openPackageLibrary = async refresh => {
    const dialog = node('dialog');
    dialog.id = 'package-library';
    dialog.setAttribute('aria-label', 'Community packages');
    const status = node('p');
    status.setAttribute('role','status');
    const body = node('div');
    const privateMode = () => document.body.classList.contains('ct-private');
    const active = () => dialog.open && !privateMode();
    let local, busy = false, dirty = false;
    const run = async action => {
      if (busy || !active()) return;
      busy = true;
      body.inert = true;
      status.textContent = 'Working…';
      try {
        await action();
        if (status.textContent === 'Working…') status.textContent = '';
      } catch (error) { status.textContent = error.message; }
      finally { busy = false; body.inert = false; }
    };
    function button(title, fn, css = '') {
      const b = node('button', title, css);
      b.type = 'button';
      b.onclick = () => run(fn);
      return b;
    }
    const close = node('button','Close');
    close.onclick = () => dialog.close();
    const head = node('div', '', 'dlg-head');
    head.append(node('h2','Community packages'), close);
    dialog.append(head, status, body);
    if (privateMode()) return;
    document.body.append(dialog);
    const conceal = () => dialog.close();
    window.addEventListener('chat-concealed', conceal);
    dialog.onclose = () => {
      window.removeEventListener('chat-concealed', conceal);
      dialog.remove();
      if (dirty && !privateMode()) refresh().catch(() => {});
    };
    dialog.showModal();
    function download(pack) {
      if (!active()) return;
      const link = node('a');
      link.href = URL.createObjectURL(new Blob([JSON.stringify(pack)], { type:'application/json' }));
      link.download = 'zerozero-package.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 15000);
      status.textContent = 'Package prepared. Check the download, text and audio before sharing.';
    }
    function display(items, exporting, starter) {
      body.replaceChildren();
      const tools = node('div', '', 'pkg-actions');
      tools.append(button('Back', home));
      const choices = [];
      const commit = button(exporting ? 'Save package' : 'Import selected', async () => {
        const chosen = choices.filter(c => c.box.checked).map(c => c.item);
        if (!chosen.length || chosen.length > 50) invalid('Select between 1 and 50 items.');
        if (exporting) {
          download(await prepare(chosen, local));
        } else {
          const fresh = await catalog();
          if (fresh.profile !== local.profile) invalid('Profile changed. Reopen the library.');
          dirty = true;
          await install(chosen, fresh, active);
          await home();
          status.textContent = 'Imported ' + chosen.length + (chosen.length === 1 ? ' item.' : ' items.') + ' Review in each tool before enabling.';
        }
      }, 'primary');
      const total = node('span');
      function count() {
        const n = choices.filter(c => c.box.checked).length;
        total.textContent = n + ' selected';
        commit.disabled = n === 0 || n > 50;
      }
      if (starter) {
        tools.append(button('Save full starter', () => download(validate({format, version:1, items}))),
          button('Select available', () => {
            for (const {box} of choices) box.checked = !box.disabled;
            count();
          }));
        if (starter.description) body.append(node('p', starter.description));
      }
      tools.append(total, commit);
      body.append(node('h3', exporting ? 'Choose what to share' : 'Review before importing'),
        node('p', exporting ? 'Only selected definitions and audio are included. Check every line for private information. Custom sounds must be selected with their automations.'
          : 'Plugins, automations, text boxes and alerts start disabled. Decks require matching local controls. Sounds are stored without playing. Existing items are never replaced.'), tools);
      for (const item of items) {
        const { kind, data } = item;
        const row = node('section', '', 'pkg-choice');
        const label = node('label');
        const box = node('input');
        box.type = 'checkbox';
        box.onchange = count;
        const conflict = !exporting && local.entries[kind]?.some(x => x.name.toLowerCase().trim() === data.name.toLowerCase().trim());
        const blocked = !exporting && !local.entries[kind];
        const reason = conflict ? 'Already exists' : blocked ? 'Enable the corresponding feature first' : '';
        box.disabled = !!reason;
        label.append(box, node('strong', data.name), node('small', labels[kind]));
        const details = node('details');
        const info = kind === 'sound' ? {name:data.name, mime:data.mime, encodedBytes:data.content?.length}
          : exporting && kind === 'deck' ? data.ids.map(id => local.controls.find(c => c.id === id)?.label ?? 'Unavailable') : data;
        details.append(node('summary', 'Inspect settings'), node('pre', JSON.stringify(info, null, 2)));
        row.append(label, node('p', reason || permissions(item)), details);
        choices.push({ item, box });
        body.append(row);
      }
      if (!items.length) body.append(node('p','Nothing to export yet. Start by saving a plugin or an automation.'));
      count();
      dialog.scrollTop = 0;
    }
    async function home() {
      local = await catalog();
      if (!active()) return;
      const file = node('input');
      file.hidden = true;
      file.type = 'file';
      file.accept = '.json,application/json';
      file.onchange = () => run(async () => {
        const source = file.files[0];
        file.value = '';
        if (!source) return;
        if (source.size > maxBytes) invalid('Choose a package smaller than 12 MiB.');
        const pack = validate(JSON.parse(await source.text()));
        if (active()) display(pack.items, false);
      });
      const tools = node('div', '', 'pkg-actions');
      tools.append(button('Open package', () => file.click(), 'primary'), button('Build a package', () =>
        display(Object.entries(local.entries).flatMap(([kind, list]) => (list || []).map(data => ({kind, data}))), true)), file);
      body.replaceChildren(node('p', 'Exchange local JSON files with other creators. No accounts, uploads or remote downloads.'), tools,
        node('h3','Try a starter'));
      for (const kit of starters) body.append(button(kit.name, () => display(validate({format, version:1, items:kit.items}).items, false, kit)));
      body.append(node('h3','Available in this profile'));
      for (const [kind, items] of Object.entries(local.entries)) {
        body.append(node('p', labels[kind] + ' · ' + (items ? items.length : 'Unavailable')));
      }
      dialog.scrollTop = 0;
    }
    await run(home);
  };
})();
