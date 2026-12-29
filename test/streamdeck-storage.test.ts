import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { dataDir } from '../src/settings.ts';
import { streamDeckStore } from '../src/obs-routes.ts';

async function setup(name:string) {
  const dir = join(dataDir(),name);
  await mkdir(dir,{recursive:true});
  const path = join(dir,'streamdeck.json');
  const entries = new Map<string,string>();
  const vault = {
    async saveSecret(account:string,value:string) { entries.set(account,value); },
    async loadProtectedSecret(account:string) { return entries.get(account) ?? null; },
    async deleteSecret(account:string) { entries.delete(account); },
  };
  return {dir,path,entries,vault,store:streamDeckStore(dir,vault)};
}

test('OBS link migration keeps working links and reads back protected data before replacing the file', async () => {
  const {dir,path,vault,entries,store} = await setup('migration');
  const token = randomBytes(16).toString('hex');
  await writeFile(path,JSON.stringify({token}));
  await store('migrate');
  const marker = JSON.parse(await readFile(path,'utf8'));
  assert.deepEqual(Object.keys(marker),['account']);
  assert.ok(entries.get(marker.account) === token);
  const restarted = streamDeckStore(dir,vault);
  assert.ok(await restarted('use') === token);
  const next = await restarted('rotate');
  assert.ok(next !== token);
  assert.ok(!entries.has(marker.account));
  assert.ok(await streamDeckStore(dir,vault)('use') === next);
});

test('locked storage does not activate a plaintext fallback or invalidate working links', async () => {
  const {dir,path,vault,store} = await setup('locked');
  const token = randomBytes(16).toString('hex');
  const original = JSON.stringify({token});
  await writeFile(path,original);
  const load = vault.loadProtectedSecret;
  vault.loadProtectedSecret = async () => null;
  await assert.rejects(store('migrate'),/protected storage/);
  await assert.rejects(store('use'),/protected storage/);
  assert.ok(await readFile(path,'utf8') === original);
  vault.loadProtectedSecret = load;
  await store('migrate');
  vault.loadProtectedSecret = async () => null;
  await assert.rejects(store('rotate'),/protected storage/);
  await assert.rejects(streamDeckStore(dir,vault)('copy'),/protected storage/);
  vault.loadProtectedSecret = load;
  assert.ok(await streamDeckStore(dir,vault)('use') === token);
});

test('only explicit link creation initializes protected storage, once for simultaneous copies',async()=>{
  const {dir,store,entries} = await setup('fresh');
  await store('migrate');
  assert.equal(await store('use'),'');
  assert.deepEqual(await readdir(dir),[]);
  const links = await Promise.all([store('copy'),store('copy'),store('copy')]);
  assert.equal(new Set(links).size,1);
  assert.equal(entries.size,1);
});

test('Windows protected storage round-trips a synthetic Stream Deck credential', {skip:process.platform !== 'win32'}, async ()=>{
  assert.ok(process.env.ZZB_SECRET_SERVICE === 'ZeroZeroBotTest' && process.env.ZEROZERO_BOT_DATA);
  const {dir,path} = await setup('windows');
  const token = await streamDeckStore(dir)('copy');
  const marker = JSON.parse(await readFile(path,'utf8'));
  const sealed = await readFile(join(dataDir(),marker.account+'-token.dpapi'),'utf8');
  assert.ok(sealed.length > 0 && !sealed.includes(token));
  assert.ok(await streamDeckStore(dir)('use') === token);
});
