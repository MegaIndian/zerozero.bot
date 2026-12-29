import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { aiSettings, ask, loadAiSettings, saveAiSettings } from '../src/ask.ts';
import { AI_TOOLS } from '../src/ai-tools.ts';
import { askLocalJson, cleanLocalUrl, listLocalModels, remoteModel } from '../src/local-llm.ts';
import { handleMcp } from '../src/mcp.ts';
import { profileDataDir, setFeature } from '../src/settings.ts';
import { OBS_TOOL_NAMES } from '../src/obs-tools.ts';

async function catalog(): Promise<string[]> {
  const reply: any = await handleMcp({jsonrpc:'2.0',id:1,method:'tools/list'});
  return reply.result.tools.map((t:any)=>t.name);
}

test('legacy MCP defaults require opt-in and OBS needs a separate grant', async () => {
  await setFeature('obs',true);
  const stats = AI_TOOLS.map(t=>t.name);
  assert.deepEqual(await catalog(),stats);
  await writeFile(join(profileDataDir(),'ai-settings.json'),JSON.stringify({mcpCanBuild:true}));
  await loadAiSettings();
  assert.deepEqual(await catalog(),stats);
  await saveAiSettings({mcpCanBuild:true});
  const build = await catalog();
  assert.ok(build.length > stats.length);
  assert.ok(!build.some(name=>OBS_TOOL_NAMES.includes(name)));
  await saveAiSettings({mcpCanControlObs:true});
  await loadAiSettings();
  const obs = await catalog();
  assert.ok(OBS_TOOL_NAMES.every(name=>obs.includes(name)));
  await saveAiSettings({mcpCanBuild:false});
  assert.deepEqual(await catalog(),stats);
  assert.equal(aiSettings().mcpCanControlObs,false);
});

test('moderator building does not grant chat access to OBS', async t => {
  await setFeature('obs',true);
  await saveAiSettings({provider:'local',localModel:'model',localUrl:'http://127.0.0.1:11434/v1'});
  const catalogs:string[][] = [];
  t.mock.method(globalThis,'fetch',async (_url:string, opts:RequestInit)=>{
    catalogs.push(JSON.parse(String(opts.body)).tools.map((tool:any)=>tool.function.name));
    return Response.json({choices:[{message:{content:'ok'}}]});
  });
  await ask('Question',{asker:'moderator',canBuild:true});
  await ask('Question');
  assert.ok(catalogs[0].length > AI_TOOLS.length);
  assert.ok(!catalogs[0].some(name=>OBS_TOOL_NAMES.includes(name)));
  assert.ok(OBS_TOOL_NAMES.every(name=>catalogs[1].includes(name)));
});

test('AI settings prompt separately for listing and sending, including an HTTP warning', () => {
  const source = readFileSync(new URL('../public/ask.js', import.meta.url),'utf8');
  const logic = source.slice(source.indexOf('  function endpoint()'), source.indexOf('  function syncMcp()'));
  const localUrl = {value:'http://127.0.0.1:11434/v1'};
  const prompts:string[] = [];
  let allow = false;
  const approve = runInNewContext(logic+'\napproveServer', {
    URL, providerForm:{localUrl}, window:{confirm:(msg:string)=>{prompts.push(msg); return allow;}},
  });
  assert.equal(approve(true).approvedRemoteUrl,'');
  assert.equal(prompts.length,0);
  localUrl.value = 'http://model.example/v1/chat/completions';
  assert.throws(()=>approve(true),/cancelled/);
  assert.match(prompts[0],/unencrypted.*chat.*transcripts/);
  assert.match(prompts[0],/once to list/);
  allow = true;
  assert.equal(approve(false).approvedRemoteUrl,'http://model.example/v1');
  assert.match(prompts[1],/Allow this profile/);
});

test('remote model discovery and chat require exact approval and never follow redirects',async t=>{
  const address = 'https://model.example/v1';
  const calls:string[] = [];
  t.mock.method(globalThis,'fetch',async (url:string,opts:RequestInit)=>{
    assert.equal(opts.redirect,'error');
    calls.push(url);
    return Response.json({data:[{id:'sample'}],choices:[{message:{content:'{}'}}]});
  });
  for (const host of ['127.0.0.1','localhost','[::1]']) assert.equal(remoteModel('http://'+host),false);
  assert.equal(cleanLocalUrl(address+'?key=example'),null);
  assert.equal(cleanLocalUrl(address+'#fragment'),null);
  await writeFile(join(profileDataDir(),'ai-settings.json'),JSON.stringify({provider:'local',localModel:'sample',localUrl:address}));
  await loadAiSettings();
  await assert.rejects(ask('Hello'),/Confirm/);
  await assert.rejects(listLocalModels(address),/Confirm/);
  await assert.rejects(askLocalJson({url:address,model:'sample',schema:{},user:'Hi',system:''}),/Confirm/);
  await assert.rejects(saveAiSettings({localUrl:address,approvedRemoteUrl:address+'/elsewhere'}),/Confirm/);
  assert.equal(calls.length,0);
  assert.deepEqual(await listLocalModels(address,address),['sample']);
  await assert.rejects(ask('Hello'),/Confirm/);
  await saveAiSettings({localUrl:address,approvedRemoteUrl:address});
  await loadAiSettings();
  await ask('Hello');
  await assert.rejects(saveAiSettings({localUrl:address+'/other'}),/Confirm/);
  await saveAiSettings({localUrl:'http://localhost:11434/v1'});
  assert.equal(aiSettings().approvedRemoteUrl,'');
  assert.deepEqual(calls,[address+'/models',address+'/chat/completions']);
});
