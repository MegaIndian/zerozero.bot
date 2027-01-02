import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { openRecent } from '../src/recent-chat.ts';
import { dataDir } from '../src/settings.ts';
import { logChat } from '../src/chat-log.ts';
import { removeRange } from '../src/retention.ts';
import type { ChatMessage } from '../src/types.ts';

test('restart restores retained chat in order only for the correct channel and profile',async () => {
  const dir = join(dataDir(),'desk');
  const s = {twitchChannel:'one',youtubeChannel:''};
  const now = Date.UTC(2026,11,29,0,0,1);
  const chat = await openRecent(dir);
  function record(id:string, delta:number, extra:Partial<ChatMessage>={}) {
    const msg:ChatMessage = {type:'chat',platform:'twitch',id,user:'Test',userId:id,time:now+delta,badges:[],
      parts:[{type:'text',text:'!death 5'}],kind:'message',...extra};
    logChat(msg);
    chat.track(msg,s);
  }
  record('old',-86400001);
  record('first',-2000);
  record('deleted',-500);
  record('hidden',-400,{hidden:'hidden'});
  record('shared',-300,{otherChannel:true});
  record('event',-200,{kind:'highlight'});
  record('second',-100);
  record('second',-100);
  chat.track({type:'moderation',platform:'twitch',action:'delete',messageId:'deleted',by:'app'},s);
  await chat.flush();
  const again = await openRecent(dir);
  assert.deepEqual((await again.restore(s,now)).map(m=>m.id),['first','second']);
  assert.deepEqual((await again.restore({...s,twitchChannel:'https://twitch.tv/ONE'},now)).map(m=>m.id),['first','second']);
  assert.deepEqual(await again.restore({...s,twitchChannel:''},now),[]);
  assert.deepEqual(await again.restore({...s,twitchChannel:'other'},now),[]);
  assert.deepEqual(await (await openRecent(join(dataDir(),'elsewhere'))).restore(s,now),[]);
  await removeRange(now-3000,now-1500);
  assert.deepEqual((await again.restore(s,now)).map(m=>m.id),['second']);
  again.track({type:'moderation',platform:'twitch',action:'clear',by:'platform'},s);
  await again.flush();
  assert.deepEqual(await (await openRecent(dir)).restore(s,now),[]);
});

test('range deletion and timed pruning clear open and inactive profile indexes without resurrecting entries', async t => {
  const { readFile, mkdir, writeFile } = await import('node:fs/promises');
  const { setRetention, prune } = await import('../src/retention.ts');
  t.after(async () => { await setRetention('forever'); });
  const now = Date.now(), day = 86400000;
  const root = dataDir(), inactive = join(root, 'profiles', 'away');
  const settings = { twitchChannel: 'host', youtubeChannel: '' };
  const active = await openRecent(root);
  function track(id: string, time: number) {
    active.track({ type: 'chat', platform: 'twitch', id, time, user: 'Viewer', userId: id,
      badges: [], parts: [{ type: 'text', text: 'hello' }], kind: 'message' }, settings);
  }
  const file = (dir: string) => join(dir, 'recent-chat.json');
  const ids = async (dir: string) => JSON.parse(await readFile(file(dir), 'utf8')).map((r: any) => r.id);
  track('old', now - 3000);
  track('start', now - 2000);
  track('end', now - 1000);
  track('keep', now);
  await active.flush();
  await mkdir(inactive, { recursive: true });
  await writeFile(file(inactive), await readFile(file(root)));
  await removeRange(now - 2000, now - 1000, true);
  for (const dir of [root, inactive]) assert.deepEqual(await ids(dir), ['old', 'start', 'end', 'keep']);
  await removeRange(now - 2000, now - 1000);
  for (const dir of [root, inactive]) assert.deepEqual(await ids(dir), ['old', 'keep']);
  track('later', now + 1);
  await active.flush();
  assert.deepEqual(await ids(root), ['old', 'keep', 'later']);
  await setRetention('1d');
  await prune(now + day);
  track('new', now + 2);
  await active.flush();
  assert.deepEqual(await ids(root), ['keep', 'later', 'new']);
  assert.deepEqual(await ids(inactive), ['keep']);
});
