import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const code = readFileSync(new URL('../public/chat-compose.js', import.meta.url), 'utf8');

test('automation drafts never send or overwrite a message and are scoped to the current profile', () => {
  const d = mount();
  d.tools(true);
  const proposal = d.form.children[4];
  d.emit({type:'chat-draft',profile:'other',text:'No'});
  assert.equal(proposal.hidden,true);
  d.type('my message');
  d.emit({type:'chat-draft',profile:'test',text:'Review this'});
  proposal.children[1].onclick();
  assert.equal(d.input.value,'my message');
  d.type('');
  proposal.children[1].onclick();
  assert.equal(d.input.value,'Review this');
  assert.equal(proposal.hidden,true);
  assert.equal(d.requests.length,0);
});

test('chat composer stays out of OBS and detached windows', () => {
  for (const search of ['?overlay=1', '?popout=chat', '?chat=another']) runInNewContext(code, { URLSearchParams, location: { search } });
});

function mount() {
  const window = Object.assign(new EventTarget(), { chatEmotes: new Map([['Wave', 'https://example.invalid/wave']]) });
  const row = (user: string) => ({ dataset: { user, platform: 'twitch' }, getClientRects: () => [1] });
  let form: any;
  let privateMode = false;
  const tabs = { hidden: true, querySelector: () => null };
  const elements = {
    'desk-foot': { before: (node: any) => { form = node; } },
    chat: { querySelectorAll: () => [row('viewer'), row('viewer'), row('another')] },
    chats: tabs,
  };
  class Element {
    children: any[] = [];
    value = '';
    text = '';
    selectionStart = 0;
    selectionEnd = 0;
    constructor(tag: string) { if (tag === 'select') this.value = 'main'; }
    append(...kids: any[]) { this.children.push(...kids); }
    replaceChildren(...kids: any[]) { this.children = kids; }
    setAttribute() {}
    removeAttribute() {}
    scrollIntoView() {}
    focus() {}
    setRangeText(text: string, start: number, end: number) { this.value = this.value.slice(0, start) + text + this.value.slice(end); }
    get selectedOptions() { return this.children.filter(c => c.value === this.value); }
  }
  const requests: any[] = [];
  const document = {
    getElementById: (key: keyof typeof elements) => elements[key],
    createElement: (tag: string) => new Element(tag),
    body: { classList: { contains: () => privateMode } },
  };
  runInNewContext(code, {
    window, document, URLSearchParams, location: { search: '' }, MutationObserver: class { observe() {} },
    Option: class { constructor(text: string, value: string) { Object.assign(this, { text, value }); } },
    fetch: async (path: string, init: any) => {
      assert.equal(path, JSON.parse(init.body).platform === 'kick' ? '/api/kick/tools' : '/api/chat/send');
      requests.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ sent: true }) };
    },
  });
  const [menu, context, notice, line] = form.children;
  const [select, input] = line.children;
  const emit = (detail: object) => window.dispatchEvent(new CustomEvent('zzb-event', { detail }));
  const tools = (enabled: boolean) => window.dispatchEvent(new CustomEvent('chat-tools', { detail: { enabled, profile: 'test' } }));
  const type = (value: string) => {
    input.value = value;
    input.selectionStart = input.selectionEnd = value.length;
    input.oninput({});
  };
  return {
    form, menu, context, notice, select, input, emit, tools, type, tabs, requests,
    kick: (detail: object) => window.dispatchEvent(new CustomEvent('kick-account', { detail })),
    reply: (window as any).replyToChat,
    key: (key: string) => input.onkeydown({ key, preventDefault() {} }),
    submit: () => form.onsubmit({ preventDefault() {} }),
    hide: () => { privateMode = true; },
  };
}

test('local commands stay private and sent history does not cross destinations', async () => {
  const app = mount();
  app.tools(true);
  app.emit({type:'auth',login:'stream'});
  app.emit({type:'status',platform:'twitch',state:'connected',detail:'#stream'});
  app.type('/mentions');
  await app.submit();
  assert.equal(app.requests.length,0);
  app.type('First');
  await app.submit();
  app.type('In progress');
  app.key('ArrowUp');
  assert.equal(app.input.value,'First');
  app.key('ArrowDown');
  assert.equal(app.input.value,'In progress');
  app.select.value = 'youtube';
  app.select.onchange();
  app.key('ArrowUp');
  assert.equal(app.input.value,'In progress');
  assert.equal(app.requests.length,1);
});

test('autocomplete replaces only the token and never posts on selection', () => {
  const app = mount();
  assert.equal(app.form.hidden, true);
  app.tools(true);
  assert.equal(app.form.hidden, false);
  app.type('Hello @vi');
  assert.equal(app.menu.children.length, 1);
  app.key('Enter');
  assert.equal(app.input.value, 'Hello @viewer ');
  app.type('Hello @viewer :wa');
  app.key('Tab');
  assert.equal(app.input.value, 'Hello @viewer Wave ');
  assert.equal(app.requests.length, 0);
});

test('Kick drafts require a live owner session, review after reconnect, and never fall back to Twitch', async () => {
  const app = mount();
  app.tools(true);
  const state = { connected: true, account: 'example', channel: 'example', session: 'first' };
  app.kick(state);
  app.select.value = 'kick';
  app.select.onchange();
  app.type('Hello');
  app.kick({ ...state, session: 'second' });
  await app.submit();
  assert.equal(app.requests.length, 0);
  await app.submit();
  assert.deepEqual(app.requests[0], { profile: 'test', platform: 'kick', sender: 'example', role: 'kick',
    destination: 'example', action: 'send', session: 'second', message: 'Hello' });
  app.type('No connection');
  app.kick({ connected: false });
  await app.submit();
  assert.equal(app.requests.length, 1);
});

test('explicit replies use the chosen channel and parent, private and other chats cannot submit', async () => {
  const app = mount();
  app.tools(true);
  app.emit({ type: 'status', platform: 'twitch', state: 'connected', detail: '#stream' });
  app.emit({ type: 'auth', login: 'stream' });
  app.reply({ user: 'viewer', platform: 'twitch', id: 'parent' });
  app.type('Hi');
  assert.equal(app.context.hidden, false);
  await app.submit();
  assert.deepEqual(app.requests, [{ profile: 'test', platform: 'twitch', role: 'main', sender: 'stream', destination: 'stream', message: 'Hi', replyTo: 'parent' }]);
  assert.equal(app.context.hidden, true);
  assert.equal(app.input.value, '');
  app.type('Do not post');
  app.tabs.hidden = false;
  await app.submit();
  app.tabs.hidden = true;
  app.hide();
  await app.submit();
  assert.equal(app.requests.length, 1);
});

test('YouTube uses an @mention and requires review if the live video has changed', async () => {
  const app = mount();
  app.tools(true);
  app.emit({ type: 'status', platform: 'youtube', state: 'connected', detail: 'video abcdef12345' });
  app.emit({ type: 'youtube-auth', channel: 'Stream' });
  app.reply({ user: 'viewer', platform: 'youtube', id: 'parent' });
  assert.equal(app.input.value, '@viewer ');
  app.type('@viewer Hi');
  app.emit({ type: 'status', platform: 'youtube', state: 'connected', detail: 'video abcdef54321' });
  await app.submit();
  assert.equal(app.requests.length, 0);
  assert.match(app.notice.textContent, /Review/);
  await app.submit();
  assert.equal(app.requests[0].destination, 'abcdef54321');
  assert.equal(app.requests[0].replyTo, undefined);
});
