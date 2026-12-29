import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { dataDir } from '../src/settings.ts';
import { bridgeMessage, dockEvent, eventHub, soundBank, templates } from '../src/studio-tools.ts';

test('docks and filtered subscriptions omit private, hidden and anonymous data', () => {
  const hub = eventHub();
  const output:string[] = [];
  const res = Object.assign(new EventEmitter(), {
    writeHead() {}, write(line:string) { output.push(line); }, end() { this.emit('close'); }
  });
  assert.throws(() => hub.subscribe(res as any,'notes'));
  hub.subscribe(res as any,'activity,chat');
  const activity = {type:'activity',user:'private',anonymous:true,kind:'gift',notes:'secret'};
  const chat = bridgeMessage({platform:'kick',user:'guest',message:'hello',userId:'privileged',badges:['mod']});
  assert.equal(chat.userId,undefined);
  assert.deepEqual(chat.badges,[]);
  assert.throws(() => bridgeMessage({...chat,platform:'twitch',message:'hello'}));
  for (const e of [{...chat,hidden:true},{...chat,otherChannel:true},{type:'chat-draft',text:'private'}]) {
    assert.equal(dockEvent(e),undefined);
    hub.publish(e);
  }
  assert.doesNotMatch(JSON.stringify(dockEvent(activity)),/private|secret/);
  hub.publish(activity);
  hub.publish(chat);
  hub.publish({type:'obs'});
  hub.close();
  hub.publish(chat);
  assert.equal(output.length,3);
  assert.doesNotMatch(output.join(''),/private|secret|privileged/);
  assert.match(output[2],/hello/);
});

test('deck templates store only granted control IDs and names', () => {
  const dir = dataDir();
  templates(dir,['inbox'],{action:'saveTemplate',name:'Review',ids:['inbox','unknown'],token:'secret',code:'private'});
  assert.deepEqual(templates(dir,[]),[{name:'Review',ids:['inbox']}]);
  assert.throws(()=>templates(dir,['inbox'],{action:'saveTemplate',name:'Review',ids:['inbox'],createOnly:true}));
});

test('sound labels follow bank edits without exposing audio data', () => {
  const bank = soundBank(dataDir());
  const upload = {action:'upload',name:'ding',mime:'audio/wav',data:Buffer.from('RIFF1234WAVE').toString('base64')};
  assert.throws(()=>bank.change({...upload,mime:'audio/ogg'}));
  const [sound] = bank.change(upload);
  assert.deepEqual(soundBank(dataDir()).list(),[{id:sound.id,name:'ding'}]);
  assert.equal(bank.get(sound.id)?.data,upload.data);
  bank.change({action:'remove',id:sound.id});
  assert.deepEqual(bank.list(),[]);
});
