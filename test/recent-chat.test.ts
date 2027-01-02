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
