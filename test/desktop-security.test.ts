import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { EventEmitter } from 'node:events';
import { externalLinks, installPermissions } from '../desktop/security.mjs';
import { RELEASES } from '../desktop/updates.mjs';

const base = 'http://127.0.0.1:4777';
const foreign = 'https://example.invalid';
const page = (url = base + '/') => ({ getURL: () => url, isDestroyed: () => false });

test('only the main desk may capture audio or notify, while same-origin overlays can copy', () => {
  const main = page();
  let check!: Function, request!: Function;
  installPermissions({
    setPermissionCheckHandler(fn:Function) { check = fn; },
    setPermissionRequestHandler(fn:Function) { request = fn; },
  }, base, () => main);
  function permission(contents:unknown, name:string, opts:object = {}) {
    let result;
    request(contents,name,(allowed:boolean)=>{ result = allowed; },
      { requestingUrl:base+'/', isMainFrame:true, ...opts });
    return result;
  }
  assert.equal(check(main,'media',base,{mediaType:'audio'}),true);
  assert.equal(check(main,'media',base,{mediaType:'video'}),false);
  assert.equal(check(main,'media',base,{mediaType:'audio',securityOrigin:foreign}),false);
  assert.equal(check(null,'notifications',base),true);
  assert.equal(check(null,'notifications',foreign),false);
  assert.equal(permission(main,'notifications'),true);
  assert.equal(permission(main,'media',{mediaTypes:['audio']}),true);
  assert.equal(permission(main,'media',{mediaTypes:['audio','video']}),false);
  assert.equal(permission(main,'media',{mediaTypes:['audio'],isMainFrame:false}),false);
  assert.equal(permission(main,'media',{mediaTypes:['audio'],requestingUrl:foreign}),false);
  assert.equal(permission(page(),'media',{mediaTypes:['audio']}),false);
  assert.equal(permission(page(),'notifications'),false);
  assert.equal(permission(main,'clipboard-sanitized-write',{requestingUrl:base+'/overlays.html',isMainFrame:false}),true);
  assert.equal(permission(main,'clipboard-sanitized-write',{requestingUrl:foreign}),false);
  for (const p of ['geolocation','clipboard-read','display-capture','openExternal','usb','unknown']) {
    assert.equal(check(main,p,base),false);
    assert.equal(permission(main,p),false);
  }
});

test('external links default to Cancel, hide parameters and reject non-web schemes', async () => {
  const prompts:any[] = [], opened:string[] = [];
  let consent = false;
  const open = externalLinks({releases:RELEASES,
    prompt:async (options:object)=>{prompts.push(options);return consent;},
    launch:(url:string)=>opened.push(url)});
  for (const url of ['invalid','file:///sample','mailto:test','https://name@example.invalid/']) assert.equal(await open(url),false);
  assert.equal(prompts.length,0);
  assert.equal(await open(foreign+'/channel?hidden=1#sample'),false);
  assert.equal(prompts[0].defaultId,0);
  assert.match(prompts[0].message,/https:\/\/example\.invalid/);
  assert.doesNotMatch(JSON.stringify(prompts),/hidden=1|sample/);
  assert.equal(await open(foreign,true),false);
  assert.deepEqual(opened,[]);
  assert.equal(await open(RELEASES,true),true);
  assert.equal(await open('https://www.twitch.tv/activate'),true);
  assert.equal(prompts.length,2);
  consent = true;
  assert.equal(await open('http://example.invalid/channel'),true);
  assert.match(prompts.at(-1).detail,/not encrypted/);
  assert.equal(opened.at(-1),'http://example.invalid/channel');
});

test('child windows inherit sandboxing and cannot navigate to an external origin', () => {
  const code = readFileSync(new URL('../desktop/main.mjs',import.meta.url),'utf8');
  const links:string[] = [];
  let create!: Function;
  const contents = Object.assign(new EventEmitter(),page(),{ setWindowOpenHandler(fn:Function){create=fn;} });
  runInNewContext(code.slice(code.indexOf('function guardLinks('),code.indexOf('// --- Pop-outs'))+'guardLinks(contents)', {
    contents, isOurs:(url:string)=>new URL(url).origin===base, popoutPanel:()=>null, openExternal:(url:string)=>links.push(url),
  });
  const local = create({url:base+'/?chat=friend'});
  assert.equal(local.action,'allow');
  const prefs = local.overrideBrowserWindowOptions.webPreferences;
  assert.ok(prefs.sandbox && prefs.contextIsolation && !prefs.nodeIntegration);
  assert.equal(create({url:foreign}).action,'deny');
  let stops = 0;
  const event = {url:foreign,preventDefault(){stops++;}};
  contents.emit('will-navigate',event);
  contents.emit('will-redirect',event);
  assert.equal(stops,2);
  assert.deepEqual(links,[foreign,foreign]);
  const files = JSON.parse(readFileSync(new URL('../desktop/package.json', import.meta.url),'utf8')).build.files;
  assert.ok(files.includes('security.mjs'));
});
