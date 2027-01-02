import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { chatSubTier } from '../src/twitch.ts';

const code = readFileSync(new URL('../public/chat-tools.js', import.meta.url), 'utf8');
const source = code.slice(code.indexOf('  function channelAliases('), code.indexOf('  function configure()'));
function aliases(channels: Record<string, string>) {
  return Array.from(runInNewContext(source + '\nchannelAliases(channels)', { channels }));
}

test('YouTube watch URLs and channel IDs do not create chat mentions', () => {
  for (const youtubeChannel of ['https://www.youtube.com/watch?v=aaaaaaaaaaa', 'https://youtu.be/aaaaaaaaaaa', 'UC' + 'a'.repeat(22)]) {
    assert.deepEqual(aliases({ youtubeChannel }), []);
  }
});

test('chat highlights keep channel names and YouTube handles across platforms', () => {
  assert.deepEqual(aliases({
    twitchChannel: 'https://www.twitch.tv/example_chat/',
    kickChannel: 'kick.com/example-live',
    youtubeChannel: 'https://youtube.com/@café/live',
  }), ['example_chat', 'example-live', 'café']);
  assert.deepEqual(aliases({ youtubeChannel: '@channel' }), ['channel']);
});

function mount(options = {}, storage = new Map<string,string>()) {
  const elements = new Map(), events = new Map(), handlers = new Map(), frames: Function[] = [], created: any[] = [];
  function element(tag = ''): any {
    const classes = new Set();
    const attrs = new Map();
    const el: any = {
      tag, selectedIndex: 0, value: '', options: [], children: [], dataset:{}, isConnected:true,
      scrollHeight:0, scrollTop:0, clientHeight:200,
      classList: { contains: (key: string) => classes.has(key), toggle(key: string, on: boolean) { on ? classes.add(key) : classes.delete(key); } },
      style: { setProperty(key:string,value:string) { Object.assign(this,{[key]:value}); } },
      add(opt: any) { this.options.push(opt); },
      addEventListener() {}, setAttribute(k:string,v:string) { attrs.set(k,v); }, getAttribute(k:string) { return attrs.get(k); },
      append(...kids:any[]) { this.children.push(...kids); },
      before() {}, replaceChildren(...kids:any[]) { this.children = kids; this.options = []; },
      querySelector(s:string) { return s.startsWith('.chat-tab') || s.startsWith('img.') ? null : element(); },
      querySelectorAll() { return []; }, getClientRects() { return [1]; },
      insertBefore(child:any) { child.parent = this; this.children.push(child); },
      remove() { if (this.parent) this.parent.children = this.parent.children.filter((item:any) => item !== this); },
      click() { this.onclick?.(); }, close() { this.open=false; this.onclose?.(); }, showModal() { this.open=true; },
      focus(){}, select(){}, checkValidity(){return true;},
    };
    created.push(el);
    return el;
  }
  function get(id: string) {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  }
  const window: any = {
    chatProfile: 'Test', chatToolsEnabled: true,
    addEventListener(name: string, fn: Function) { events.set(name, fn); }, dispatchEvent() {},
  };
  runInNewContext(code, {
    document: { getElementById: get, createElement: element, body: element(), addEventListener(k:string,f:Function) { handlers.set(k,f); },
      querySelector: () => created.find(e=>e.open) },
    location: { search: '', origin:'http://127.0.0.1:49312' },
    navigator: { clipboard: { writeText: async (url:string) => { window.copied = url; } } }, window, URLSearchParams, CustomEvent, Event,
    Option: class { constructor(label: string, value: string) { Object.assign(this, { label, value }); } },
    localStorage: { getItem: (k:string) => storage.get(k) ?? JSON.stringify(options), setItem: (k:string,v:string) => storage.set(k,v) },
    requestAnimationFrame: (cb:Function) => frames.push(cb),
  });
  const chat = get('chat');
  function append(msg: object, from?:object, restored = false) {
    const row = element();
    row.previousElementSibling = chat.children.at(-1);
    if (row.previousElementSibling) row.previousElementSibling.nextElementSibling = row;
    else chat.firstElementChild = row;
    chat.children.push(row);
    const detail = { msg, row, from, restored };
    window.chatRowData.set(row, detail);
    events.get('chat-row')({ detail });
    return detail;
  }
  function search(text: string, index = 0) {
    get('ct-filter').selectedIndex = index;
    get('ct-query').value = text;
    get('ct-query').oninput();
  }
  const dialog = () => created.find(e=>e.open);
  function inside(root:any, text:string) {
    const all = root.children.flatMap((c:any) => [c,...c.children,...c.children.flatMap((d:any)=>d.children || [])]);
    const result = all.find((e:any) => e.textContent === text || e.getAttribute?.('aria-label') === text);
    assert.ok(result,text);
    return result;
  }
  return { window, append, search, get, dialog, inside, events,
    flush: () => { while (frames.length) frames.shift()!(); },
    shortcut: (key:string) => handlers.get('keydown')({ altKey:true,key,target:{closest:()=>false},preventDefault(){} }),
    columns: () => created.find(e=>e.className==='ct-panes').children.filter((e:any)=>e.className==='ct-side') };
}

test('OBS docks copy separate local links on the running port and respect the profile switch', () => {
  const m = mount();
  m.get('open-obs-docks').click();
  for (const [label,feed] of [['Chat only','chat-only'],['Events only','events'],['Chat and events','chat'],['Follows and raids','arrivals']]) {
    const url = 'http://127.0.0.1:49312/dock.html?feed='+feed;
    assert.equal(m.inside(m.dialog(),label+' URL').value,url);
    m.inside(m.dialog(),'Copy OBS dock URL for '+label).click();
    assert.equal(m.window.copied,url);
  }
  m.events.get('chat-tools')({detail:{enabled:false,profile:'Test'}});
  m.get('open-obs-docks').click();
  assert.match(m.dialog().children[1].textContent,/Advanced chat tools/);
  assert.equal(m.dialog().children.length,2);
});

test('live search applies combined terms to both existing and new messages and clears filters', () => {
  const { append, search } = mount();
  const msg = { user: 'Viewer', platform: 'twitch', badges: [], parts: [{ text: 'Next level?' }] };
  const a = append({ ...msg, id: '1', firstMessage: true });
  search('From:VIEWER in:twitch next is:reply');
  assert.ok(a.row.classList.contains('ct-filtered'));
  const b = append({ ...msg, id: '2', reply: { parent: '1' } });
  assert.ok(!b.row.classList.contains('ct-filtered'));
  search('is:first   level', 3);
  assert.ok(!a.row.classList.contains('ct-filtered'));
  assert.ok(b.row.classList.contains('ct-filtered'));
  search('');
  assert.ok(!b.row.classList.contains('ct-filtered'));
});

test('saved preferences and new ignore entries apply to existing and future rows', () => {
  const { append, window } = mount({ hide: 'Spam, spoilers', phrases: 'great, fun', aliases: 'Host' });
  const msg = { user: 'Viewer', userId: '42', platform: 'twitch', badges: [], parts: [{ text: '@Host hello!' }] };
  const a = append(msg);
  assert.ok(a.row.classList.contains('ct-mention'));
  assert.ok(window.chatTextIgnored('SPOILERS!'));
  assert.ok(append({ ...msg, parts: [{ text: 'Fun' }] }).row.classList.contains('ct-highlight'));
  window.ignoreChatter(msg);
  assert.ok(a.row.classList.contains('ct-ignore'));
  assert.ok(append({ ...msg, user: 'Changed' }).row.classList.contains('ct-ignore'));
  assert.ok(!append({ ...msg, platform: 'kick' }).row.classList.contains('ct-ignore'));
});

test('a reply hides its parent name immediately when the original account is ignored', () => {
  const m = mount();
  const msg = { user:'Original',userId:'1',platform:'twitch',id:'a',parts:[{text:'Hi'}],badges:[] };
  m.append(msg);
  const answer:any = m.append({...msg,user:'Responder',userId:'2',id:'b',reply:{parent:'a'}});
  assert.equal(answer.parentButton.textContent,'↪ Original');
  m.window.ignoreChatter(msg);
  assert.equal(answer.parentButton.textContent,'↪ Thread');
});

const sample = (user:string, text:string, platform = 'twitch') => ({ user, platform, parts:[{ text }], badges:['Mod'] });

test('search supports boolean operators, quoted phrases, lists, badges and validation without executing input', () => {
  const m = mount();
  const first = m.append(sample('Viewer','good game!'));
  const second = m.append(sample('Guest','good http://example.org game','youtube'));
  m.search('("good game" OR from:guest) AND badge:mod NOT has:link');
  assert.ok(!first.row.classList.contains('ct-filtered'));
  assert.ok(second.row.classList.contains('ct-filtered'));
  m.search('in:youtube,kick from:guest,friend | is:first');
  assert.ok(first.row.classList.contains('ct-filtered'));
  assert.ok(!second.row.classList.contains('ct-filtered'));
  m.search('from:guest AND (is:mod');
  assert.equal(m.get('ct-query').getAttribute('aria-invalid'),'true');
  m.search('-from:guest');
  assert.equal(m.get('ct-query').getAttribute('aria-invalid'),'false');
  assert.ok(second.row.classList.contains('ct-filtered'));
});

test('bounded regex search handles classes, anchors, escaped operators, alternatives and Boolean queries', () => {
  const m = mount();
  const first = m.append(sample('alex','HELLO 23!'));
  const second = m.append(sample('Jo','A+b?'));
  const third = m.append(sample('Pat','hello 23! late'));
  const matches = (q:string) => {
    m.search(q);
    assert.equal(m.get('ct-query').getAttribute('aria-invalid'),'false',q);
    return [first,second,third].map(d=>!d.row.classList.contains('ct-filtered'));
  };
  assert.deepEqual(matches('regex:"^hel+o\\s[0-9]+!$"'),[true,false,false]);
  assert.deepEqual(matches('ReGeX:"^HELLO .\\d!$|a\\+b\\?$" !from:jo'),[true,false,false]);
  assert.deepEqual(matches('regex:"^\\D+$" OR from:pat'),[false,true,true]);
  assert.deepEqual(matches('!regex:"^h[^0-9]+[2-5]?3!$"'),[false,true,true]);
  assert.deepEqual(matches('regex:late$'),[false,false,true]);
  assert.deepEqual(matches('regex:"^\\w*\\+b\\?"'),[false,true,false]);
});

test('pathological expressions never reach a backtracking engine', () => {
  const m = mount();
  const a = m.append(sample('user','a'.repeat(10000)));
  m.search('regex:"'+'a*'.repeat(28)+'b$"');
  assert.equal(m.get('ct-query').getAttribute('aria-invalid'),'false');
  assert.ok(a.row.classList.contains('ct-filtered'));
  for (const pattern of ['(a+)+$','[','\\1','[z-a]','[a-z]*+','a**','a'.repeat(31),'1|2|3|4|5','(?=a)']) {
    m.search('regex:"'+pattern+'"');
    assert.equal(m.get('ct-query').getAttribute('aria-invalid'),'true',pattern);
  }
  m.search('regex:a regex:b regex:c');
  assert.equal(m.get('ct-query').getAttribute('aria-invalid'),'true');
});

test('Twitch search accepts badge IDs, tier lists, prefixed usernames and channel event modifiers', () => {
  assert.equal(chatSubTier({badges:'subscriber/0'}),1);
  assert.equal(chatSubTier({badges:'vip/1,subscriber/2006,bits/1'}),2);
  assert.equal(chatSubTier({badges:'subscriber/3012'}),3);
  assert.equal(chatSubTier({badges:'founder/1'}),undefined);
  assert.equal(chatSubTier({'msg-id':'subgift','msg-param-sub-plan':'3000'}),undefined);
  assert.equal(chatSubTier({'msg-id':'resub','msg-param-sub-plan':'Prime'}),1);
  const m = mount();
  const d = m.append({...sample('Alex','hello'),firstMessage:true,rewardId:'r',event:{type:'bits'},
    subTier:3,badgeIcons:[{id:'no_video'}]});
  const b = m.append(sample('Jo','hello'));
  m.search('from:@alex,@friend !from:guest subtier:1,3 badge:no_video is:first-msg is:cheer-msg is:redemption');
  assert.ok(!d.row.classList.contains('ct-filtered'));
  assert.ok(b.row.classList.contains('ct-filtered'));
  m.search('from:Jo,Sam is:timeout is:disabled');
  assert.ok(b.row.classList.contains('ct-filtered'));
  b.row.classList.toggle('removed',true);
  b.row.dataset.removal = 'timeout';
  m.events.get('zzb-event')({detail:{type:'moderation'}});
  assert.ok(!b.row.classList.contains('ct-filtered'));
});

test('extra columns have independent filters, stay bounded, and restore saved appearance on reload', () => {
  const store = new Map<string,string>();
  const m = mount({},store);
  m.search('from:main');
  m.get('ct-split').click();
  m.get('ct-split').click();
  m.get('ct-split').click();
  m.shortcut('n');
  assert.equal(m.columns().length,3);
  const second = m.columns()[0], third = m.columns()[1];
  const query = m.inside(second,'Second chat search');
  query.value = 'is:question';
  query.oninput();
  const source = m.inside(third,'Third chat');
  source.value = 'youtube';
  source.onchange();
  m.append(sample('Guest','What now?', 'youtube'));
  m.append(sample('Guest','Another reply','youtube'));
  m.flush();
  assert.equal(second.children.at(-1).children.length,1);
  assert.equal(third.children.at(-1).children.length,2);
  m.get('ct-layouts').click();
  const form = m.dialog();
  m.inside(form,'Text size in pixels').value = '20';
  m.inside(form,'Apply').click();
  m.inside(form,'Layout name').value = 'Talk show';
  m.inside(form,'Save layout').click();
  const restored = mount({},store);
  assert.equal(restored.columns().length,3);
  assert.equal(restored.get('ct-query').value,'from:main');
  assert.equal(restored.inside(restored.columns()[0],'Second chat search').value,'is:question');
  assert.equal(restored.append(sample('Main','Hi')).row.style['--ct-size'],'20px');
  for (let i=0;i<280;i++) restored.append(sample('Guest','Question '+i+'?', 'youtube'));
  restored.flush();
  assert.equal(restored.columns()[0].children.at(-1).children.length,250);
});

test('desktop alerts coalesce, conceal message content and close in streamer mode', () => {
  const m = mount({aliases:'Host',desktopAlerts:true});
  const shown:object[] = [];
  let closed = false;
  m.window.Notification = class {
    static permission = 'granted';
    constructor(title:string, options:object) { shown.push({title,options}); }
    close() { closed = true; }
  };
  m.events.get('zzb-event')({detail:{type:'chat-live'}});
  m.append(sample('Retained','@Host older message'), undefined, true);
  assert.equal(shown.length,0);
  m.append(sample('Sensitive','@Host private question'));
  m.append(sample('Sensitive','@Host another'));
  assert.equal(shown.length,1);
  assert.doesNotMatch(JSON.stringify(shown),/Sensitive|Host|private/);
  m.shortcut('h');
  assert.equal(closed,true);
  m.append(sample('Sensitive','@Host'));
  assert.equal(shown.length,1);
});

test('mention inbox distinguishes custom alerts and suppresses replay, ignored, deleted and private messages', () => {
  const m = mount({ aliases:'Host', ignore:'spam', rules:'in:youtube is:question', keyInbox:'z' });
  m.append(sample('Early','@Host'));
  m.append(sample('Guest','@Host'),{id:'side',label:'Guest channel'});
  m.events.get('zzb-event')({detail:{ type:'chat-live' }});
  m.append(sample('Viewer','@Host'));
  m.append(sample('Spam','@Host'));
  m.append(sample('Viewer','What time?', 'youtube'));
  m.flush();
  assert.equal(m.get('ct-inbox').textContent,'@ 2');
  m.shortcut('z');
  const dialog = m.dialog();
  const feed = dialog.children.at(-1);
  m.flush();
  assert.equal(feed.children.length,3);
  assert.match(feed.children[1].children[1].textContent,/Guest channel/);
  const picker = m.inside(dialog,'Inbox view');
  picker.value = 'alerts';
  picker.onchange();
  m.flush();
  assert.equal(feed.children.length,1);
  m.inside(dialog,'Mark all read').click();
  assert.equal(m.get('ct-inbox').textContent,'@');
  const deleted = m.append(sample('Viewer','@Host'));
  deleted.row.classList.toggle('removed',true);
  m.flush();
  assert.equal(m.get('ct-inbox').textContent,'@');
  dialog.close();
  m.shortcut('h');
  m.append(sample('Viewer','@Host'));
  m.flush();
  assert.equal(m.get('ct-inbox').textContent,'@');
  m.shortcut('z');
  assert.ok(!m.dialog());
});

test('portable exports exclude private identifiers and rule text by default and review precedes application', async () => {
  const source = mount({ aliases:'PrivateUser', ignore:'twitch:123', rules:'from:PrivateUser', returning:true });
  source.events.get('zzb-event')({detail:{ type:'other-chats',on:true,chats:[{id:'friend-id',label:'PrivateGuest'}] }});
  source.search('from:PrivateUser');
  source.get('ct-split').click();
  source.inside(source.columns()[0],'Second chat').value = 'chat:friend-id';
  source.get('ct-layouts').click();
  source.inside(source.dialog(),'Ocean').click();
  source.inside(source.dialog(),'Share or import a setup').click();
  const preview = source.inside(source.dialog(),'Export preview');
  assert.doesNotMatch(preview.value,/PrivateUser|friend-id|PrivateGuest|returning|ignore|twitch:123/);
  const pkg = JSON.parse(preview.value);
  assert.equal(pkg.theme.font,'Verdana');
  assert.equal(pkg.layout[1].source,'unassigned');
  assert.equal(pkg.layout[0].query,'');
  const consent = source.dialog().children.find((el:any) => el.tag === 'label').children[0];
  consent.checked = true;
  consent.onchange();
  assert.equal(JSON.parse(preview.value).layout[0].query,'from:PrivateUser');
  const store = new Map<string,string>();
  const target = mount({ ignore:'twitch:456',streamer:false },store);
  target.get('ct-layouts').click();
  target.inside(target.dialog(),'Share or import a setup').click();
  const file = target.inside(target.dialog(),'Choose chat package');
  file.files = [{size:500,text:()=>Promise.resolve(JSON.stringify(pkg))}];
  await file.onchange();
  assert.equal(store.size,0);
  target.inside(target.dialog(),'New layout name').value = 'Imported';
  target.inside(target.dialog(),'Apply reviewed changes').click();
  assert.equal(target.columns().length,1);
  assert.equal(target.inside(target.columns()[0],'Second chat').value,'unassigned');
  const prefs = JSON.parse(store.get('zzb-chat-tools-Test')!);
  assert.equal(prefs.ignore,'twitch:456');
  assert.equal(prefs.font,'Verdana');
  assert.equal(prefs.returning,false);
});

test('invalid package sources, privilege fields, queries and appearance never reach apply', async () => {
  const store = new Map<string,string>();
  const target = mount({},store);
  target.get('ct-layouts').click();
  target.inside(target.dialog(),'Share or import a setup').click();
  const dialog = target.dialog();
  const file = target.inside(dialog,'Choose chat package');
  const valid = JSON.parse(target.inside(dialog,'Export preview').value);
  for (const change of [
    { version:2 }, { ignore:['not allowed'] }, { theme:{ ...valid.theme, font:'url(https://example.invalid)' } },
    { theme:{...valid.theme, size:100} }, { theme:{ ...valid.theme, streamer:false } },
    { layout:[{...valid.layout[0],source:'chat:private-channel'}] },
    { layout:[{...valid.layout[0],query:'(broken'}] }, { layout:Array(5).fill(valid.layout[0]) },
  ]) {
    file.files = [{size:500,text:()=>Promise.resolve(JSON.stringify({...valid,...change}))}];
    await file.onchange();
    assert.equal(dialog.children.at(-1).children.length,0);
    assert.ok(dialog.children.at(-1).textContent);
  }
  assert.equal(store.size,0);
});
