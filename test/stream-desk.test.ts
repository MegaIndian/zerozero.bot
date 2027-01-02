import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const html = read('public/index.html');

test('desk names stay inline with the message in both default and compact chat', () => {
  const base = read('public/style.css');
  const overrides = read('public/desk.css') + read('public/chat-tools.css');
  assert.match(base, /\.msg \.head, \.msg \.paid\s*\{[^}]*display:\s*inline-flex/);
  assert.doesNotMatch(overrides, /\.msg \.head\s*\{[^}]*display:\s*(flex|block)\b/);
  assert.doesNotMatch(overrides, /\.msg \.sep\s*\{[^}]*display:\s*none/);
  assert.match(overrides, /\.head \.who\s*\{\s*order:\s*1/);
  assert.match(overrides, /\.ct-compact #chat \.msg\s*\{[^}]*--row-gap:/);
});

test('inline separators skip virtualized rows and reset when names fit again', () => {
  const code = read('public/app.js');
  const fit = runInNewContext(code.slice(code.indexOf('let measureCtx;'), code.indexOf('let lastChatWidth')) + '\nfitName');
  const sep = { classList: { contains: (name: string) => name === 'sep' }, style: { left: '-3px' } };
  let visible = false;
  const user = {
    nextElementSibling: sep, firstChild: { data: 'Viewer' }, scrollWidth: 50, clientWidth: 50,
    checkVisibility: (options: { contentVisibilityAuto: boolean }) => !options.contentVisibilityAuto || visible,
    getBoundingClientRect() { assert.ok(visible, 'must not force offscreen layout'); return { width: 50 }; },
  };
  fit(user);
  assert.equal(sep.style.left, '-3px');
  visible = true;
  fit(user);
  assert.equal(sep.style.left, '');
});

test('browser links confirm external destinations privately and leave local exports alone', () => {
  const handlers = new Map<string,Function>();
  const prompts:string[] = [];
  let accepted = false;
  runInNewContext(read('public/external-links.js'),{
    document:{addEventListener:(type:string,handler:Function)=>handlers.set(type,handler)},
    window:{confirm:(text:string)=>{ prompts.push(text); return accepted; }},
    location:new URL('http://127.0.0.1:4777/'),URL
  });
  function follow(href:string, type='click',download=false) {
    let blocked = false;
    handlers.get(type)!({type,button:type==='click'?0:1,target:{closest:()=>({href,hasAttribute:()=>download})},
      preventDefault(){blocked=true;},stopImmediatePropagation(){}});
    return !blocked;
  }
  assert.ok(follow('/overlays.html'));
  assert.ok(follow('blob:http://127.0.0.1:4777/example','click',true));
  assert.ok(!follow('javascript:void(0)'));
  assert.equal(prompts.length,0);
  assert.ok(!follow('https://example.org/watch?private=123#secret','auxclick'));
  assert.match(prompts[0],/example.org/);
  assert.doesNotMatch(prompts[0],/private|secret/);
  accepted = true;
  assert.ok(follow('http://example.org/watch'));
  assert.match(prompts[1],/not encrypted/);
});

test('delayed follow events keep chat pinned during a burst but a manual scroll pauses it', () => {
  const code = read('public/app.js');
  const chat = Object.assign(new EventTarget(), { classList: { remove() {}, toggle() {} }, scrollTop: 0, scrollHeight: 500, clientHeight: 100 });
  const resume = new EventTarget();
  const { followLatest, following } = runInNewContext([
    code.slice(code.indexOf('let stickToBottom'), code.indexOf('const prefs =')),
    code.slice(code.indexOf("chat.addEventListener('scroll'"), code.indexOf('const viewers =')),
    '({ followLatest, following: () => stickToBottom })',
  ].join('\n'), { chat, resume, performance, followIncoming: () => { chat.scrollTop = chat.scrollHeight - chat.clientHeight; } });
  followLatest();
  chat.scrollHeight += 400;
  chat.dispatchEvent(new Event('scroll'));
  assert.equal(following(), true);
  // A layout shift without input must stay live, even well away from the bottom.
  chat.scrollTop -= 80;
  chat.dispatchEvent(new Event('scroll'));
  assert.equal(following(), true);
  assert.equal(chat.scrollTop, chat.scrollHeight - chat.clientHeight);
  chat.dispatchEvent(Object.assign(new Event('wheel'), { deltaY: -24 }));
  chat.scrollTop = chat.scrollHeight - chat.clientHeight - 24;
  chat.dispatchEvent(new Event('scroll'));
  assert.equal(following(), false);
  chat.scrollTop = chat.scrollHeight - chat.clientHeight;
  chat.dispatchEvent(new Event('scroll'));
  assert.equal(following(), true);
});
const ids = Array.from(html.matchAll(/\sid=["']([^"']+)["']/g), m => m[1]);

test('the desk keeps one set of live controls and still loads the original panels', () => {
  assert.equal(new Set(ids).size, ids.length, 'duplicate IDs can redirect existing click handlers');
  for (const id of [
    'sidebar', 'pf-button', 'pf-current', 'pf-menu', 'pf-name-form', 'pf-features-dlg',
    'open-predictions', 'open-graph', 'open-overlays', 'open-settings', 'add-chat', 'chats', 'chat',
    'status-twitch', 'status-youtube', 'viewers-total', 'opt-time', 'update-button',
    'desk', 'desk-activity', 'desk-predictions', 'desk-obs',
  ]) assert.ok(ids.includes(id), 'Missing #' + id);

  const scripts = Array.from(html.matchAll(/<script\b[^>]*\bsrc=["']\/?([^"']+)["']/g), m => m[1]);
  for (const name of [
    'app', 'panels', 'profile', 'chats', 'moderation', 'viewers', 'predictions', 'voice',
    'auto-predictions', 'commands', 'people', 'controls', 'ask', 'onstream', 'activity',
    'tts', 'banned-words', 'history', 'update', 'obs', 'popout', 'desk', 'desk-summary',
  ]) assert.equal(scripts.filter(s => s === name + '.js').length, 1, name + ' must load once');
});

test('the desk does not mount or subscribe in OBS, chat-only windows or pop-outs', () => {
  // No DOM, network or event APIs: these windows must exit before wiring the main UI.
  const scripts = ['desk.js', 'desk-summary.js'];
  for (const search of ['?overlay=1&viewers=1', '?chat=other', '?popout=chat', '?popout=activity']) {
    for (const filename of scripts) {
      runInNewContext(read('public/' + filename), { location: { search }, URLSearchParams }, { filename });
    }
  }
});

// Use the actual page IDs and run the real handlers without a browser or network.
class Element extends EventTarget {
  children: Element[] = [];
  textContent = '';
  dataset = {};
  hidden = false;
  onclick?: () => void | Promise<void>;
  append(...nodes: Element[]) { this.children.push(...nodes); }
  replaceChildren(...nodes: Element[]) { this.children = nodes; }
  setAttribute() {}
  getAttribute() { return null; }
  querySelector() { return null; }
  find(text: string): Element | undefined {
    if (this.children.some(child => child.textContent === text)) return this;
    for (const child of this.children) {
      const found = child.find(text);
      if (found) return found;
    }
  }
}

function page() {
  const elements = Object.fromEntries(ids.map(id => [id, new Element()]));
  const document = Object.assign(new EventTarget(), {
    head: new Element(), body: { dataset: {} }, title: '',
    getElementById: (id: string) => elements[id], createElement: () => new Element(),
  });
  return { elements, document };
}

test('sidebar keeps direct actions and expands the original controls for each profile', () => {
  const script = read('public/desk.js');
  function element(): any {
    return {
      children: [], attrs: {}, classList: { toggle() {}, contains() { return false; } },
      append(...nodes: any[]) { this.children.push(...nodes); },
      prepend(node: any) { this.children.unshift(node); },
      get firstElementChild() { return this.children[0]; },
      get lastElementChild() { return this.children.at(-1); },
      setAttribute(k: string, v: string) { this.attrs[k] = v; },
      getAttribute(k: string) { return this.attrs[k]; },
      querySelector() { return null; },
    };
  }
  const nav = element(), chat = element(), controls = new Map();
  nav.querySelector = () => chat;
  const byId = (id: string) => {
    if (!controls.has(id)) controls.set(id, element());
    return controls.get(id);
  };
  let notify!: Function;
  runInNewContext(script.slice(script.indexOf('  const order ='), script.lastIndexOf('})();')), {
    nav, byId, document: { createElement: element, createElementNS: element },
    window: new EventTarget(), getComputedStyle: (button: any) => button,
    MutationObserver: class { constructor(fn: Function) { notify = fn; } observe() {} },
  });
  const groups = nav.children.filter((item: any) => item.className === 'desk-group');
  assert.deepEqual(nav.children, [chat, byId('open-activity'), ...groups, byId('open-settings')]);
  assert.deepEqual(groups.map((g: any) => g.firstElementChild.lastElementChild),
    ['Community', 'Stream', 'Bot tools', 'AI & voice', 'Production']);
  const tools = groups[2], toggle = tools.firstElementChild;
  assert.ok(tools.lastElementChild.children.includes(byId('open-plugins')));
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  toggle.onclick();
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  toggle.onclick();
  const command = byId('open-commands');
  command.classList.contains = () => true;
  command.closest = () => tools;
  notify([{ target: command, attributeName: 'class' }]);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  for (const item of tools.lastElementChild.children) item.display = 'none';
  notify([{ target: command, attributeName: 'hidden' }]);
  assert.equal(tools.hidden, true);
  command.display = 'flex';
  notify([{ target: command, attributeName: 'hidden' }]);
  assert.equal(tools.hidden, false);
});

test('the desk mirrors live state, removes screened activity and drops stale connection data', () => {
  const { document, elements } = page();
  const window = new EventTarget();
  runInNewContext(read('public/desk-summary.js'), { document, window, URLSearchParams, location: { search: '' } });
  const emit = (detail: object, event = 'zzb-event') => window.dispatchEvent(new CustomEvent(event, { detail }));
  const activity = elements['desk-activity'];
  const prediction = elements['desk-predictions'];
  const obs = elements['desk-obs'];
  emit({ id: '1', time: Date.now(), user: 'Viewer', label: 'Followed', group: 'follows' }, 'zzb-activity-preview');
  assert.ok(activity.find('Viewer'));
  emit({ type: 'activity', id: '1', offStream: true });
  assert.ok(!activity.find('Viewer'));

  emit({ type: 'obs', status: 'connected', current: 'Main', streaming: true });
  assert.ok(obs.find('Main'));
  const outcomes = [{ title: 'Yes', points: 3 }, { title: 'No', points: 2 }];
  emit({ type: 'prediction', prediction: { title: 'Will we win?', status: 'ACTIVE', outcomes } });
  assert.ok(prediction.find('60%'));
  assert.ok(prediction.find('40%'));
  window.dispatchEvent(new Event('zzb-disconnected'));
  assert.ok(!obs.find('Main'));
  assert.ok(!prediction.find('Will we win?'));
});

test('the profile menu requests a switch and reloads the desk', async () => {
  const { document, elements } = page();
  const menu = elements['pf-menu'];
  menu.hidden = true;
  const profiles = [{ id: 'stream', label: 'Stream' }, { id: 'test', label: 'Test' }];
  const features = ['workspaces', 'activity', 'predictions', 'obs', 'counters'].map(id => ({ id, on: false }));
  const state = { active: 'test', label: 'Test', profiles, features };
  const calls: unknown[] = [];
  const window = new EventTarget();
  runInNewContext(read('public/profile.js'), {
    window, URLSearchParams,
    location: { search: '', reload: () => calls.push('reload') },
    document,
    fetch: async (path: string, init?: { body: string }) => {
      if (init) calls.push([path, JSON.parse(init.body)]);
      return { ok: true, json: async () => state };
    },
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(elements['pf-current'].textContent, 'Test');
  // Profile choices must hide both the original actions and the new shortcuts.
  const style = document.head.children.find(child => child.textContent.includes('#open-workspaces'));
  assert.ok(style);
  for (const target of ['open-counters', 'desk-activity-card', 'desk-predictions-card', 'desk-obs-card']) {
    assert.ok(style.textContent.includes('#' + target), 'Disabled feature remains on the desk: ' + target);
  }
  elements['pf-button'].onclick!();
  assert.equal(menu.hidden, false);
  await menu.find('Stream')!.onclick!();
  assert.equal(menu.hidden, true);
  assert.deepEqual(calls, [['/api/profiles/switch', { id: 'stream' }], 'reload']);
});

test('Get Ready to Stream is mounted beside the profile switcher only when available', async () => {
  const sidebar = html.match(/<aside\b[^>]*\bid=["']sidebar["'][^>]*>([\s\S]*?)<\/aside>/)?.[1];
  assert.ok(sidebar);
  assert.match(sidebar, /class=["'][^"']*\bpf-switch\b/);
  assert.ok(!ids.includes('open-workspaces'), 'the desktop preload owns this button');
  for (const available of [false, true]) {
    const events: string[] = [];
    let ready: (() => Promise<void>) | undefined;
    let click: ((event: { isTrusted: boolean }) => void) | undefined;
    const mounted: { id: string; textContent: string }[] = [];
    const ipcRenderer = {
      invoke: async (name: string) => { assert.equal(name, 'workspace:available'); return available; },
      send: (name: string) => events.push(name),
    };
    runInNewContext(read('desktop/preload.cjs'), {
      process: { argv: ['--zzb-workspaces'] },
      require: () => ({ ipcRenderer, contextBridge: { exposeInMainWorld() {} } }),
      window: { addEventListener(name: string, fn: typeof ready) { if (name === 'DOMContentLoaded') ready = fn; } },
      document: {
        createElement: () => ({ addEventListener(name: string, fn: typeof click) { if (name === 'click') click = fn; } }),
        querySelector: (selector: string) => selector === '#sidebar .pf-switch' ? { after: mounted.push.bind(mounted) } : null,
      },
    });
    assert.ok(ready);
    await ready();
    assert.equal(mounted.length, available ? 1 : 0);
    if (!available) continue;
    assert.equal(mounted[0].id, 'open-workspaces');
    assert.equal(mounted[0].textContent, 'Get Ready to Stream');
    assert.ok(click);
    click({ isTrusted: false });
    assert.deepEqual(events, []);
    click({ isTrusted: true });
    assert.deepEqual(events, ['workspace:open']);
  }
});
