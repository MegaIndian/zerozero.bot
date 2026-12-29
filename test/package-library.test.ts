import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { join } from 'node:path';
import { dataDir } from '../src/settings.ts';
import { createAutomations } from '../src/automations.ts';
import { pluginStore } from '../src/plugins.ts';

const code = readFileSync(new URL('../public/package-library.js', import.meta.url), 'utf8');
function library(fetch: Function = () => assert.fail('unexpected request')) {
  const window: any = {};
  runInNewContext(code.replace('window.openPackageLibrary =',
    'window.core = { catalog, prepare, install, validate, permissions, starters }; window.openPackageLibrary ='), {
    URLSearchParams, window, location: { search: '' }, fetch, structuredClone, atob, btoa, Blob,
  });
  return window.core;
}
const pack = (...items: any[]) => ({ format:'zerozero.package', version:1, items });
const sample = { kind:'plugin', data:{version:1, name:'Simple', widget:{title:'Viewer count',metric:'viewers'}} };
const sound = { kind:'sound', data:{ name:'Sample', mime:'audio/wav', content:btoa('RIFF0000WAVE') } };
const clipId = 'clip-12345678-1234-1234-1234-123456789abc';
const action = { kind:'automation', data:{
  name:'Button', trigger:{type:'manual'}, steps:[{type:'repeat',count:1,steps:[{type:'sound',sound:'shared:Sample'}]}],
}};
const deck = { kind:'deck', data:{name:'Test',buttons:[{type:'action',label:'Demo'}]} };
const basic = { profile:'test', pluginRevision:'v1', automationRevision:'v1',
  controls:[{id:'action:local-id',label:'Demo'}],
  entries:{plugin:[],automation:[],deck:[],text:[],alert:[],sound:[]} };

test('community packages isolate detached windows and describe all starter permissions', () => {
  for (const search of ['?overlay=1','?chat=other','?popout=activity']) runInNewContext(code, {URLSearchParams,location:{search}});
  const { validate, permissions, starters } = library();
  for (const kit of starters) {
    validate(pack(...kit.items));
    for (const item of kit.items) assert.ok(permissions(item));
  }
  assert.match(permissions(action), /audio/);
  const notices = { kind: 'automation', data: { ...action.data, steps: [{type:'draft', text:'Hi'}, {type:'moderators', text:'Review chat'}] } };
  validate(pack(notices));
  assert.match(permissions(notices), /manual send.*paired moderators/);
  assert.match(permissions({kind:'plugin',data:{command:{trigger:'!check'}}}), /publicly/);
});

test('Orbit quiz imports disabled, prepares a prompt and scores simulated players independently', async t => {
  const dir = join(dataDir(), 'quiz');
  const notices: string[] = [], cues: any[] = [];
  const engine = createAutomations(dir, basic.profile, text => notices.push(text), cue => cues.push(cue));
  t.after(() => engine.stop());
  const plugins = pluginStore(dir, basic.profile);
  const { starters, prepare, install } = library(async (url: string, options: any) => {
    const body = JSON.parse(options.body);
    if (url === '/api/plugins') return Response.json(plugins.update(body));
    if (url === '/api/automations') return Response.json(await engine.update(body));
    assert.fail(url);
  });
  const local = {...basic, pluginRevision:plugins.state().revision, automationRevision:engine.state().revision};
  const kit = starters.find((k: any) => k.name === 'Orbit quiz');
  const file = JSON.stringify(await prepare(kit.items, local));
  await install(JSON.parse(file).items, local, () => true);
  const [plugin] = plugins.state().plugins;
  assert.equal(plugin.enabled, false);
  plugins.update({action:'toggle', profile:basic.profile, revision:plugins.state().revision, id:plugin.id, enabled:true});
  assert.equal(plugins.commands().length, 0);
  assert.equal(plugin.manifest.widget?.metric, 'latest');
  const actions = engine.state().actions;
  assert.equal(actions.length, 4);
  for (const a of actions) {
    assert.equal(a.enabled, false);
    await engine.update({action:'toggle', profile:basic.profile, revision:engine.state().revision, id:a.id, enabled:true});
  }
  await engine.run(actions[0].id);
  assert.equal(cues[0].type, 'draft');
  assert.match(cues[0].text, /!orbit1.*!orbit2.*!orbit3/);
  assert.ok(cues[0].text.length <= 200);
  const play = (platform: string, text: string, userId = '42') => engine.trigger({
    type:'chat', platform, user:platform + 'Guest', userId, parts:[{type:'text',text}],
  });
  play('twitch', '!orbit1 a', '');
  play('twitch', '!orbit3 a');
  play('twitch', '!orbit1 a');
  play('twitch', '!orbit1 b');
  play('youtube', '!orbit1 b');
  play('twitch', '!orbit2 c');
  play('youtube', '!orbit2 a');
  play('twitch', '!orbit2 b');
  play('twitch', '!orbit3 a');
  play('youtube', '!orbit3 b');
  play('youtube', '!orbit3 a');
  play('twitch', '!orbit1 b');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(engine.state().viewerCount, 2);
  assert.equal(notices.length, 7);
  assert.match(notices[4], /twitchGuest finished with 3\/3/);
  assert.match(notices[5], /youtubeGuest finished with 0\/3/);
  assert.match(notices[6], /twitchGuest scored 0\/1/);
  assert.equal(cues.length, 1);
  assert.equal(JSON.stringify(await prepare(kit.items, local)), file);
});

test('unknown operations, sensitive data, enabled overrides and stale references never import', async () => {
  const { validate, install } = library();
  for (const bad of [
    {kind:'script',data:{name:'Bad'}}, {kind:'plugin',data:{...sample.data,enabled:true}},
    {kind:'plugin',data:{...sample.data,widget:{metric:'latest',title:'Test',html:'bad'}}},
    {kind:'plugin',data:{...sample.data,command:{trigger:'!a',response:'token=example'}}},
    {kind:'plugin',data:{...sample.data,name:'https://sample.trycloudflare.com/#example'}},
    {kind:'plugin',data:{...sample.data,name:'C:\\local\\example'}},
    {kind:'automation',data:{...action.data,steps:[{type:'repeat',count:2,steps:[{type:'run'}]}]}},
    {kind:'automation',data:{...action.data,steps:[{type:'sound',sound:clipId}]}},
    {kind:'sound',data:{...sound.data,mime:'audio/ogg'}},
    {kind:'deck',data:{...deck.data,code:'123456'}},
    action,
  ]) assert.throws(() => validate(pack(bad)));
  assert.throws(() => validate(pack(sample, sample)), /distinct/);
  await assert.rejects(install([sample, deck], {...basic, controls:[]}, () => true), /unavailable/);
  await assert.rejects(install([sample], {...basic, entries:{plugin:[sample.data]}}, () => true), /exists/);
  await assert.rejects(install([sample], basic, () => false), /stopped/);
});

test('selected exports contain only portable definitions and explicitly selected clip data', async () => {
  const { prepare, catalog } = library(async (path: string) => {
    if (path === '/api/studio/audio/' + clipId) return new Response('RIFF0000WAVE', {headers:{'Content-Type':'audio/wav'}});
    if (path === '/api/plugins') return Response.json({profile:'test',revision:'private',plugins:[{id:'private-id',enabled:true,manifest:sample.data}]});
    if (path === '/api/automations') return Response.json({profile:'test',actions:[{...action.data,enabled:true,id:'private-id',
      steps:[{type:'sound',sound:clipId}]}],variables:{token:'private'},history:['private']});
    if (path === '/api/studio/sounds') return Response.json({profile:'test',sounds:[{name:'Sample',id:clipId}]});
    if (path === '/api/decks') return Response.json({profile:'test',controls:basic.controls,invites:[{code:'private'}],
      templates:[{name:'Test',ids:['action:local-id']}]});
    return Response.json({textBoxes:[],alerts:[]});
  });
  const local = await catalog();
  const all = Object.entries(local.entries).flatMap(([kind,list]: any) => list.map((data: any) => ({kind,data})));
  await assert.rejects(prepare(all.filter(i => i.kind !== 'sound'), local), /select the sound/);
  const raw = JSON.stringify(await prepare(all, local));
  assert.doesNotMatch(raw, /private|clip-|local-id|enabled|invites|profile|variables/);
  assert.match(raw, /shared:Sample/);
  assert.match(raw, /"label":"Demo"/);
});

test('import preflights all actions and remaps audio and deck IDs without enabling controls', async () => {
  const calls: any[] = [];
  const { install, starters } = library(async (path:string, options:any) => {
    const body = JSON.parse(options.body);
    calls.push({path,body});
    assert.equal(body.profile,'test');
    if (path === '/api/studio/sounds') return Response.json({sounds:[{id:clipId,name:'Sample'}]});
    return Response.json({revision:'v2',valid:true});
  });
  await install([sample, action, sound, deck, ...starters[1].items], basic, () => true);
  assert.equal(calls[0].body.action,'validate');
  assert.equal(calls[1].body.action,'upload');
  assert.equal(calls[2].body.enabled,false);
  assert.equal(calls[3].body.draft.steps[0].steps[0].sound,clipId);
  assert.equal(calls[4].body.action,'saveTemplate');
  assert.deepEqual(calls[4].body.ids,['action:local-id']);
  assert.ok(calls.slice(5).every(c => c.body.enabled === false));
  assert.ok(calls.every(c => c.path.startsWith('/api/')));
});
