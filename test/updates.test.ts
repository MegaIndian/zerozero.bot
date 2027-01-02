import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { compareVersions, createUpdates, isBeta, newestRelease } from '../desktop/updates.mjs';

const release = (tag: string, files = ['latest.yml', 'latest-linux.yml', 'a-mac-arm64.dmg'], extra = {}) => ({
  tag_name: tag,
  html_url: `https://example.test/${tag}`,
  assets: files.map((name) => ({ name, browser_download_url: `https://example.test/${tag}/${name}` })),
  ...extra,
});

/** Stands in for GitHub: /latest is the newest release without a pre-release tick. */
const github = (all: any[], latest = all.find((r) => !r.prerelease)) =>
  (async (url: string) => {
    const body = url.endsWith('/latest') ? latest : all;
    return { ok: Boolean(body), status: body ? 200 : 404, json: async () => body };
  }) as any;

/** Stands in for electron-updater: same events, same order, same downgrade rule. */
class FakeUpdater extends EventEmitter {
  autoDownload = false;
  autoInstallOnAppQuit = true;
  allowPrerelease = true;
  allowDowngrade = false;
  isUpdateSupported = (_: any) => true;
  feed: any;
  installed = 0;
  finish: (() => void) | null = null;
  current: string;
  stable: string;
  constructor(current: string, stable: string) {
    super();
    this.current = current;
    this.stable = stable;
  }
  setFeedURL(feed: any) { this.feed = feed; }
  quitAndInstall() { this.installed++; }
  async checkForUpdates() {
    const version = this.feed.provider === 'github' ? this.stable : /download\/v([^/]+)\//.exec(this.feed.url)![1];
    const diff = compareVersions(version, this.current);
    if (diff === 0 || !this.isUpdateSupported({ version }) || (diff < 0 && !this.allowDowngrade)) {
      this.emit('update-not-available', { version });
      return {};
    }
    this.emit('update-available', { version });
    let stop!: (e: Error) => void;
    const downloadPromise = new Promise<void>((resolve, reject) => {
      stop = reject;
      this.finish = () => { this.emit('update-downloaded', { version }); resolve(); };
    });
    return { downloadPromise, cancellationToken: { cancel: () => stop(new Error('cancelled')) } };
  }
}

function windows(current: string, stable: string, releases: any[], savedChannel?: string) {
  const updater = new FakeUpdater(current, stable);
  const saved: string[] = [];
  const updates = createUpdates({
    current, packaged: true, savedChannel, platform: 'win32', arch: 'x64', fetch: github(releases),
    saveChannel: (c: string) => { saved.push(c); }, loadUpdater: async () => updater, openLink: () => {},
  });
  return { updater, updates, saved };
}
const settle = () => new Promise((r) => setTimeout(r, 5));

test('versions sort the way people expect', () => {
  const order = ['0.1.2', '0.2.0-alpha.1', '0.2.0-beta.1', '0.2.0-beta.2', '0.2.0-beta.10', '0.2.0', '0.10.0'];
  assert.deepEqual([...order].reverse().sort(compareVersions), order);
  assert.equal(compareVersions('v0.2.0', '0.2.0'), 0);
  assert.ok(isBeta('v0.2.0-beta.1') && !isBeta('0.2.0'));
});

test('the newest release skips drafts, odd tags and releases without our file', () => {
  const list = [
    release('v9.0.0', undefined, { draft: true }),
    release('v0.4.0-beta.1', ['notes.txt']),
    release('nightly'),
    release('v0.1.3'), // a small fix published after the beta
    release('v0.2.0-beta.3'),
  ];
  assert.equal(newestRelease(list, (n: string) => n === 'latest.yml').tag_name, 'v0.2.0-beta.3');
  assert.equal(newestRelease([], () => true), null);
});

test('stable never gets a beta, even one published without the pre-release tick', async () => {
  const { updates } = windows('0.1.2', '0.2.0-beta.1', [release('v0.2.0-beta.1')]);
  await updates.check();
  assert.equal(updates.status().state, 'none');
});

test('picking Beta downloads the newest beta, and the pick is saved', async () => {
  const { updater, updates, saved } = windows('0.1.3', '0.1.3', [release('v0.1.3'), release('v0.2.0-beta.2', undefined, { prerelease: true })]);
  await updates.setChannel('beta');
  assert.deepEqual(saved, ['beta']);
  assert.equal(updates.status().state, 'downloading');
  updater.finish!();
  const s = updates.status();
  assert.deepEqual([s.state, s.version, s.older, s.channel], ['ready', '0.2.0-beta.2', false, 'beta']);
  assert.equal(updater.autoInstallOnAppQuit, true);
});

test('a beta tester gets the next beta, then the finished version', async () => {
  for (const next of ['v0.2.0-beta.2', 'v0.2.0']) {
    const { updates } = windows('0.2.0-beta.1', '0.1.3', [release('v0.1.3'), release(next)]);
    await updates.check();
    assert.equal(updates.status().version, next.slice(1));
  }
});

test('back to Stable on a beta offers the older finished version', async () => {
  const { updater, updates } = windows('0.2.0-beta.1', '0.1.3', [release('v0.2.0-beta.1')], 'beta');
  await updates.setChannel('stable');
  updater.finish!();
  const s = updates.status();
  assert.deepEqual([s.state, s.version, s.older], ['ready', '0.1.3', true]);
});

test('changing your mind before the restart: the downloaded beta does not install on quit', async () => {
  const { updater, updates } = windows('0.1.3', '0.1.3', [release('v0.2.0-beta.1')]);
  await updates.setChannel('beta');
  updater.finish!();
  await settle();
  await updates.setChannel('stable');
  assert.equal(updates.status().state, 'none');
  assert.equal(updater.autoInstallOnAppQuit, false);
  updates.install();
  await settle();
  assert.equal(updater.installed, 0);
});

test('changing your mind while it downloads, with quick clicks', async () => {
  const { updates, saved } = windows('0.1.3', '0.1.3', [release('v0.2.0-beta.1')]);
  await Promise.all([updates.setChannel('beta'), updates.setChannel('stable'), updates.setChannel('beta'), updates.setChannel('stable')]);
  assert.deepEqual([updates.status().channel, updates.status().state], ['stable', 'none']);
  assert.deepEqual(saved, ['beta', 'stable', 'beta', 'stable']);
});

test('a channel we do not know is refused', async () => {
  const { updates, saved } = windows('0.1.3', '0.1.3', []);
  await assert.rejects(updates.setChannel('nightly'));
  assert.deepEqual([saved, updates.status().channel], [[], 'stable']);
});

test('Mac: beta, finished version after a beta, and back to stable', async () => {
  const opened: string[] = [];
  const mac = (current: string, releases: any[], latest: any, savedChannel?: string) => createUpdates({
    current, packaged: true, savedChannel, platform: 'darwin', arch: 'arm64', fetch: github(releases, latest),
    saveChannel: () => {}, loadUpdater: async () => { throw new Error('not on a Mac'); }, openLink: (u: string) => opened.push(u),
  });
  const beta = release('v0.2.0-beta.1');
  const old = release('v0.1.3');

  const a = mac('0.1.3', [beta, old], old);
  await a.check();
  assert.equal(a.status().state, 'none');
  await a.setChannel('beta');
  a.install();
  assert.deepEqual(opened, ['https://example.test/v0.2.0-beta.1/a-mac-arm64.dmg']);

  const b = mac('0.2.0-beta.1', [release('v0.2.0'), beta], release('v0.2.0'), 'stable');
  await b.check();
  assert.deepEqual([b.status().version, b.status().older], ['0.2.0', false]);

  const c = mac('0.2.0-beta.1', [beta, old], old, 'beta');
  await c.setChannel('stable');
  assert.deepEqual([c.status().version, c.status().older], ['0.1.3', true]);
});

test('a beta installed by hand keeps you on Beta, also after the finished version', () => {
  const first = windows('0.2.0-beta.1', '0.1.3', []);
  assert.deepEqual([first.updates.status().channel, first.saved], ['beta', ['beta']]);
  assert.equal(windows('0.2.0', '0.2.0', [], first.saved[0]).updates.status().channel, 'beta');
  const normal = windows('0.1.3', '0.1.3', []);
  assert.deepEqual([normal.updates.status().channel, normal.saved], ['stable', []]);
});

test('a copy that cannot update itself says so instead of checking forever', async () => {
  const { updater, updates } = windows('0.1.3', '0.1.3', []);
  updater.checkForUpdates = async () => null as any;
  await updates.check();
  assert.equal(updates.status().state, 'error');
});

test('manual downloads require a matching platform and architecture on both channels', async () => {
  const latest = release('v1.2.0', ['a-linux-x64.AppImage', 'a-mac-x64.dmg']);
  const beta = release('v1.3.0-beta.1', ['a-linux-arm64.AppImage', 'a-mac-arm64.dmg']);
  for (const [platform, asset] of [['linux', 'a-linux-arm64.AppImage'], ['darwin', 'a-mac-arm64.dmg']]) {
    const opened: string[] = [];
    const updates = createUpdates({ current: '1.1.0', platform, packaged: true, arch: 'arm64', appImage: '',
      saveChannel: () => {}, fetch: github([beta, latest], latest), openLink: (url: string) => opened.push(url),
      loadUpdater: () => assert.fail('manual download') });
    await updates.check();
    assert.equal(updates.status().state, 'none');
    await updates.setChannel('beta');
    assert.equal(updates.install(), false);
    assert.deepEqual(opened, ['https://example.test/v1.3.0-beta.1/' + asset]);
  }
});

test('Linux AppImages use the beta feed for their own architecture', async () => {
  const all = [release('v1.4.0', ['latest.yml']), release('v1.3.0', ['latest-linux-arm64.yml']),
    release('v1.2.0', ['latest-linux.yml'])];
  for (const [arch, version] of [['arm64', '1.3.0'], ['x64', '1.2.0']]) {
    const updater = new FakeUpdater('1.0.0', '1.4.0');
    const updates = createUpdates({ current: '1.0.0', packaged: true, platform: 'linux', arch,
      appImage: '/opt/App.AppImage', savedChannel: 'beta', fetch: github(all), loadUpdater: async () => updater });
    await updates.check();
    assert.equal(updates.status().version, version);
    updater.finish!();
    assert.equal(updates.status().state, 'ready');
  }
});

test('Linux x64 manual updates accept both builder and legacy AppImage suffixes', async () => {
  for (const cpu of ['x86_64', 'x64']) {
    const name = 'zerozero.bot-1.2.0-linux-' + cpu + '.AppImage';
    const latest = release('v1.2.0', ['a-linux-arm64.AppImage', name]);
    for (const savedChannel of ['stable', 'beta']) {
      const opened: string[] = [];
      const updates = createUpdates({ current: '1.0.0', platform: 'linux', packaged: true, arch: 'x64',
        savedChannel, appImage: '', fetch: github([latest], latest), openLink: (url: string) => opened.push(url),
        loadUpdater: () => assert.fail('manual download') });
      await updates.check();
      updates.install();
      assert.deepEqual(opened, ['https://example.test/v1.2.0/' + name]);
    }
  }
});
