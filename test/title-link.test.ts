import assert from 'node:assert/strict';
import test from 'node:test';
import { titleLink } from '../src/title-link.ts';
import { createProfile, setActive } from '../src/profiles.ts';
import { featureOn, loadFeatureChoices, setFeature } from '../src/settings.ts';
import type { StatusEvent } from '../src/types.ts';

function fixture() {
  const video = 'abc12345678';
  const chat: StatusEvent = { type: 'status', platform: 'youtube', state: 'connected', detail: 'video ' + video };
  const state = {
    profile: 'stream', enabled: true, chat,
    settings: { twitchChannel: '@Example', youtubeChannel: '@example' },
  };
  const snippet = {
    title: 'Old', channelId: 'mine', liveBroadcastContent: 'live', description: 'Keep', tags: ['one'],
    categoryId: '20', defaultLanguage: 'en', defaultAudioLanguage: 'fr',
  };
  const item = { id: video, snippet, liveStreamingDetails: { actualStartTime: 'today', actualEndTime: '' } };
  const reads: string[] = [];
  const writes: unknown[] = [];
  let twitch = 'New';
  const api = {
    signedInUser: () => ({ login: 'example', userId: '42' }),
    signedInYouTubeId: () => 'mine',
    helix: async () => ({ data: [{ broadcaster_id: '42', title: twitch }] }),
    youtube: async (method: string, path: string, body?: unknown) => {
      if (method === 'GET') reads.push(path);
      else writes.push(body);
      return { items: [item] };
    },
  };
  const link = titleLink(() => state, api);
  return { link, state, item, api, reads, writes, setTitle: (value: string) => { twitch = value; } };
}

test('external Twitch edits follow the connected video once and preserve the writable snippet', async () => {
  const f = fixture();
  await Promise.all([f.link.check(), f.link.check()]);
  await f.link.check();
  assert.deepEqual(f.reads, ['/videos?part=snippet,liveStreamingDetails&id=abc12345678']);
  assert.deepEqual(f.writes, [{ id: f.item.id, snippet: {
    title: 'New', categoryId: '20', description: 'Keep', tags: ['one'], defaultLanguage: 'en', defaultAudioLanguage: 'fr',
  } }]);
  f.setTitle('Edited on Twitch');
  await f.link.check();
  assert.equal(f.writes.length, 2);
  f.setTitle('Old');
  await f.link.check();
  assert.equal(f.writes.length, 2);
  assert.match(f.link.status().message, /already matches/);
});

test('scheduled, ended, unrelated, unconnected or invalid destinations never receive a write', async () => {
  for (const change of [
    (f: ReturnType<typeof fixture>) => f.item.snippet.liveBroadcastContent = 'upcoming',
    (f: ReturnType<typeof fixture>) => f.item.liveStreamingDetails.actualStartTime = '',
    (f: ReturnType<typeof fixture>) => f.item.liveStreamingDetails.actualEndTime = 'today',
    (f: ReturnType<typeof fixture>) => f.item.snippet.channelId = 'other',
    (f: ReturnType<typeof fixture>) => f.item.id = 'different01',
    (f: ReturnType<typeof fixture>) => f.state.chat.detail = '',
    (f: ReturnType<typeof fixture>) => f.state.settings.youtubeChannel = 'different01',
    (f: ReturnType<typeof fixture>) => f.state.settings.twitchChannel = 'other',
    (f: ReturnType<typeof fixture>) => f.setTitle('x'.repeat(101)),
    (f: ReturnType<typeof fixture>) => f.setTitle('<tag>'),
  ]) {
    const f = fixture();
    change(f);
    await f.link.check();
    assert.equal(f.writes.length, 0);
    assert.match(f.link.status().message, /Retrying/);
  }
});

test('a direct video works without chat, and a stale profile or off switch cancels an in-flight read', async () => {
  const direct = fixture();
  direct.state.settings.youtubeChannel = 'https://youtu.be/abc12345678';
  direct.state.chat.state = 'waiting';
  await direct.link.check();
  assert.equal(direct.writes.length, 1);
  for (const reason of ['profile', 'off', 'reset', 'channel', 'account']) {
    const f = fixture();
    const original = f.api.youtube;
    f.api.youtube = async (...args) => {
      if (reason === 'profile') f.state.profile = 'test';
      if (reason === 'off') f.state.enabled = false;
      if (reason === 'reset') f.link.reset();
      if (reason === 'channel') f.state.chat.detail = 'video different01';
      if (reason === 'account') f.api.signedInYouTubeId = () => 'other';
      return original(...args);
    };
    await f.link.check();
    assert.equal(f.writes.length, 0);
  }
  await assert.rejects(direct.link.change('wrong', { title: 'No', targets: ['twitch'] }), /Profile/);
});

test('explicit choice survives reload, but Beta, Test and copied profiles start off', async () => {
  process.env.ZZB_BETA = '1';
  setActive('test');
  await loadFeatureChoices();
  assert.equal(featureOn('titleLink'), false);
  await setFeature('titleLink', true);
  await loadFeatureChoices();
  assert.equal(featureOn('titleLink'), true);
  const copy = createProfile({ label: 'Copy', copyFrom: 'test', newFeaturesOn: true });
  setActive(copy.id);
  await loadFeatureChoices();
  assert.equal(featureOn('titleLink'), false);
  setActive('test');
  await loadFeatureChoices();
  assert.equal(featureOn('titleLink'), true);
  await setFeature('titleLink', false);
  await loadFeatureChoices();
  assert.equal(featureOn('titleLink'), false);
});
