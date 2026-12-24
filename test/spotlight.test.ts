import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import { setActive } from '../src/profiles.ts';
import { setFeature } from '../src/settings.ts';
import { cleanButton, pressButton, upsertButton, reloadButtons } from '../src/people.ts';
import { resetSpotlight, spotlightState, trackSpotlight } from '../src/spotlight.ts';
import type { ChatMessage } from '../src/types.ts';

setActive('test');
await reloadButtons();
const msg: ChatMessage = {
  type: 'chat', kind: 'message', id: 'first', user: 'Owl', userId: '12', platform: 'twitch',
  badges: [], parts: [{ type: 'text', text: 'Hello' }], time: Date.now(),
};
const button = { label: 'Show', action: 'spotlight', seconds: 0, sound: 'whoosh' };
const press = (id: string, messageId = msg.id) => pressButton({ ...msg, id, messageId, user: 'Fake', text: 'wrong' });
beforeEach(() => { resetSpotlight(); trackSpotlight(msg); });

test('saved button selects screened text, restores silently and clears on moderation', async () => {
  const b = await upsertButton(button);
  await reloadButtons();
  await press(b.id);
  assert.deepEqual(spotlightState(), { type: 'spotlight', message: { user: 'Owl', text: 'Hello', platform: 'twitch', expires: 0 } });
  trackSpotlight({ type: 'moderation', platform: 'twitch', action: 'delete', messageId: msg.id });
  assert.equal(spotlightState().message, null);
  await assert.rejects(press(b.id));
});

test('replacing a message cancels its timer, and a timed selection expires', async () => {
  const timed = await upsertButton({ ...button, seconds: 1 });
  const pinned = await upsertButton(button);
  trackSpotlight({ ...msg, id: 'next', parts: [{ type: 'text', text: 'Next' }] });
  await press(timed.id);
  await press(pinned.id, 'next');
  await new Promise(resolve => setTimeout(resolve, 1050));
  assert.equal(spotlightState().message?.text, 'Next');
  await press(timed.id);
  await new Promise(resolve => setTimeout(resolve, 1050));
  assert.equal(spotlightState().message, null);
});

test('a long display time does not overflow the timer or clear immediately', async () => {
  const seconds = 30 * 86400;
  const b = await upsertButton({ ...button, seconds });
  const start = Date.now();
  await press(b.id);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(spotlightState().message!.expires >= start + seconds * 1000);
});

test('rejects hidden messages, invalid options and disabled features', async () => {
  assert.throws(() => cleanButton({ ...button, seconds: -1 }));
  assert.throws(() => cleanButton({ ...button, sound: 'unknown' }));
  const b = await upsertButton(button);
  trackSpotlight({ ...msg, id: 'hidden', hidden: 'blocked' });
  await assert.rejects(press(b.id, 'hidden'));
  await setFeature('spotlight', false);
  await assert.rejects(press(b.id));
  assert.equal(spotlightState().message, null);
});
