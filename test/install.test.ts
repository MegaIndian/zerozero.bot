import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { findInstall, installImage, nativeArch, probe, run, selectAsset, verifyImage, verifyMac } from '../scripts/install.mjs';

const bytes = 'test installer';
const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
function release(suffix = 'win-x64.exe') {
  const name = 'zerozero.bot-1.2.3-' + suffix;
  return {
    tag_name: 'v1.2.3', draft: false, prerelease: false,
    assets: [{ name, size: bytes.length, digest,
      browser_download_url: 'https://github.com/MegaIndian/zerozero.bot/releases/download/v1.2.3/' + name }],
  };
}

function fixture() {
  const launches: string[] = [];
  const messages: string[] = [];
  let running: string | null = null;
  return {
    launches, messages, platform: 'win32', arch: 'x64',
    log: (text: string) => messages.push(text),
    probe: async () => running,
    installed: () => '',
    release: async () => release(),
    request: async () => new Response(bytes),
    delay: async () => {},
    mark: async (path: string) => assert.equal(readFileSync(path, 'utf8'), bytes),
    signature: (path: string) => assert.ok(existsSync(path)),
    launch(path: string, installer: boolean) {
      launches.push(path);
      running = installer ? '1.2.3' : '1.0.0';
    },
  };
}

test('only one official stable asset with a GitHub digest is eligible', () => {
  const stable = release();
  const asset = stable.assets[0];
  for (const invalid of [
    { draft: true }, { prerelease: true }, { tag_name: 'v1.2.3-beta.1' },
    { assets: [asset, asset] }, { assets: [] }, { assets: [{ ...asset, digest: '' }] },
    { assets: [{ ...asset, browser_download_url: 'https://example.org/' + asset.name }] },
    { assets: [{ ...asset, name: '../' + asset.name }] },
  ]) assert.throws(() => selectAsset({ ...stable, ...invalid }, 'win32', 'x64'));
  assert.equal(selectAsset(release('Windows-x64.exe'), 'win32', 'x64').digest, digest);
  assert.throws(() => selectAsset(stable, 'win32', 'arm64'));
});

test('default checks on every platform never download or launch', async () => {
  for (const [platform, arch, suffix] of [
    ['win32', 'x64', 'win-x64.exe'], ['darwin', 'arm64', 'mac-arm64.dmg'],
    ['darwin', 'x64', 'mac-x64.dmg'], ['linux', 'x64', 'linux-x86_64.AppImage'],
  ]) {
    const io = fixture();
    await run([], {
      ...io, platform, arch, release: async () => release(suffix), request: () => assert.fail(),
    });
    assert.ok(io.messages.some(m => m.includes(suffix)));
    assert.deepEqual(io.launches, []);
  }
});

test('corrupt, truncated, oversized, missing and unsigned assets never launch', async () => {
  for (const body of ['test installeX', 'short', bytes + 'x', null, bytes]) {
    const io = fixture();
    let checked = '';
    await assert.rejects(run(['--install'], {
      ...io, request: async () => body ? new Response(body) : new Response(null, { status: 404 }),
      signature(path: string) { checked = path; throw Error('NotSigned'); },
    }), body === bytes ? /NotSigned/ : /size|mismatch|Download/);
    assert.equal(Boolean(checked), body === bytes);
    assert.equal(existsSync(checked), false);
    assert.deepEqual(io.launches, []);
  }
});

test('verified install checks the running version, cleans up and safely repeats', async () => {
  const io = fixture();
  await run(['--verify-download'], io);
  assert.deepEqual(io.launches, []);
  await run(['--install'], io);
  assert.match(io.messages.at(-1)!, /verified: 1.2.3/);
  assert.equal(existsSync(io.launches[0]), false);
  await run(['--install'], { ...io, release: () => assert.fail() });
  assert.equal(io.launches.length, 1);
});

test('existing, simultaneous or failed starts never trigger a replacement', async () => {
  const io = fixture();
  const existing = { ...io, installed: () => 'existing', release: () => assert.fail() };
  await assert.rejects(run(['--install'], { ...existing, signature: () => { throw Error('NotSigned'); } }), /NotSigned/);
  assert.deepEqual(io.launches, []);
  await run(['--install'], { ...existing, signature: () => {} });
  assert.deepEqual(io.launches, ['existing']);
  let checks = 0;
  await assert.rejects(run(['--install'], { ...fixture(), installed: () => checks++ ? 'existing' : '' }), /appeared/);
  await assert.rejects(run(['--install'], { ...fixture(), probe: async () => null }), /did not respond/);
  await assert.rejects(run(['--install'], { ...fixture(), launch: () => { throw Error('blocked'); } }), /blocked/);
  await assert.rejects(run(['--force'], fixture()), /Use/);
});

test('a source server or another desktop version cannot confirm a fresh installation', async () => {
  for (const response of ['source', '1.2.4']) {
    const io = fixture();
    await assert.rejects(run(['--install'], {
      ...io, probe: async () => io.launches.length ? response : null,
    }), /Unexpected server or version/);
    assert.equal(io.launches.length, 1);
  }
});

test('loopback probe distinguishes desktop, source, unrelated services and redirects', async t => {
  let title = 'zerozero.bot';
  let desktop = true;
  const server = createServer((req, res) => {
    if (title === 'redirect') res.writeHead(302, { Location: '/' });
    res.end(req.url === '/' ? '<title>' + title + '</title>' : JSON.stringify({ desktop, current: '1.2.3' }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  assert.equal(await probe(address.port), '1.2.3');
  desktop = false;
  assert.equal(await probe(address.port), 'source');
  for (title of ['other', 'redirect']) await assert.rejects(probe(address.port), /Cannot verify/);
});

test('desktop packaging includes the standalone CLI outside the archive', () => {
  const { build } = JSON.parse(readFileSync(new URL('../desktop/package.json', import.meta.url), 'utf8'));
  assert.ok(build.files.includes('build/server/**'));
  assert.ok(build.asarUnpack.includes('build/server/zerozero.mjs'));
});

test('Mac hardware detection handles Rosetta and verifies bundle identity, policy and architecture', () => {
  assert.equal(nativeArch('darwin', 'x86_64', () => '1\n'), 'arm64');
  assert.equal(nativeArch('darwin', 'x86_64', () => ''), 'x64');
  assert.equal(nativeArch('linux', 'aarch64'), 'arm64');
  const calls: string[][] = [];
  const exec = (file: string, args: string[]) => {
    calls.push([file, ...args]);
    if (args[1] === 'Print :CFBundleIdentifier') return 'bot.zerozero.desktop';
    if (args[1] === 'Print :CFBundleExecutable') return 'zerozero.bot';
    return '1.2.3';
  };
  assert.equal(verifyMac('App With Spaces.app', 'x64', exec), '1.2.3');
  assert.ok(calls.some(args => args.includes('x86_64')));
  assert.ok(calls.some(args => args.includes('/usr/bin/codesign')));
  assert.ok(calls.some(args => args.includes('/usr/sbin/spctl')));
  assert.throws(() => verifyMac('bad.app', 'arm64', () => 'other'), /Unexpected/);
  assert.throws(() => verifyMac('app', 'arm64', (file: string, args: string[]) => {
    if (file.endsWith('spctl')) throw Error('blocked');
    return exec(file, args);
  }), /blocked/);
});

test('native installation verifies first, stops on blocks and reuses the installed copy', async t => {
  for (const [platform, arch, suffix] of [
    ['darwin', 'arm64', 'mac-arm64.dmg'], ['darwin', 'x64', 'mac-x64.dmg'],
    ['linux', 'x64', 'linux-x86_64.AppImage'],
  ]) {
    const home = mkdtempSync(join(tmpdir(), 'zzb install '));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const base = fixture();
    let running: string | null = null;
    const io = {
      ...base, home, platform, arch, probe: async () => running,
      release: async () => release(suffix),
      installed: () => findInstall(platform, home, join(home, 'system')),
      assess: (file: string) => assert.ok(existsSync(file)),
      installNative: platform === 'linux' ? installImage : async (_file: string, dir: string) => {
        const app = join(dir, 'zerozero.bot.app');
        mkdirSync(app);
        return app;
      },
      launchNative: async (path: string) => {
        assert.equal(path, io.installed());
        base.launches.push(path);
        return running = '1.2.3';
      },
    };
    await run(['--verify-download'], io);
    assert.equal(io.installed(), undefined);
    if (platform === 'darwin') await assert.rejects(run(['--install'], {
      ...io, assess: () => { throw Error('Gatekeeper'); },
    }), /Gatekeeper/);
    await assert.rejects(run(['--install'], { ...io, request: () => new Response('bad') }), /size/);
    assert.deepEqual(base.launches, []);
    await run(['--install'], io);
    await run(['--verify', '1.2.3'], io);
    await assert.rejects(run(['--verify', '1.2.4'], io), /Expected/);
    await run(['--install'], io);
    assert.equal(base.launches.length, 1);
    running = null;
    await run(['--install'], { ...io, request: () => assert.fail() });
    assert.equal(base.launches.length, 2);
    if (platform === 'linux') {
      const asset = selectAsset(release(suffix), platform, arch);
      const path = base.launches[0];
      const other = join(home, 'other');
      writeFileSync(other, 'replacement');
      await assert.rejects(installImage(other, join(home, 'Applications'), asset), /EEXIST/);
      assert.equal(readFileSync(path, 'utf8'), bytes);
      writeFileSync(path, 'test installeX');
      await assert.rejects(verifyImage(path, asset), /differs/);
      writeFileSync(join(home, 'Applications', 'zerozero.bot-old.AppImage'), bytes);
    } else {
      mkdirSync(join(home, 'system', 'zerozero.bot.app'), { recursive: true });
    }
    assert.throws(io.installed, /Multiple/);
  }
});

test('upgrade checks are read only and never recommend a downgrade or beta switch', async () => {
  for (const version of ['1.2.2', '1.2.3', '1.2.10', '1.3.0', '1.2.3-beta.1', 'source', null]) {
    const io = fixture();
    const check = run(['--check-upgrade'], { ...io, probe: async () => version, request: () => assert.fail() });
    if (!version || version === 'source' || version.includes('beta')) await assert.rejects(check, /stable/);
    else {
      await check;
      assert.equal(io.messages.at(-1)!.includes('Review the update'), version === '1.2.2');
    }
    assert.deepEqual(io.launches, []);
  }
});

test('helper discovery keeps paths and arguments separate and never opens the app', async t => {
  const root = mkdtempSync(join(tmpdir(), 'zzb helper '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const platform of ['darwin', 'linux', 'win32']) {
    const io = fixture();
    const file = join(root, platform === 'darwin' ? 'zerozero.bot.app' :
      platform === 'win32' ? 'zerozero.bot.exe' : 'zerozero.bot.AppImage');
    const discover = () => run(['--helper'], {
      ...io, platform, installed: () => file, probe: () => assert.fail(), release: () => assert.fail(),
    });
    const exe = platform === 'darwin' ? join(file, 'Contents', 'MacOS', 'zerozero.bot') : file;
    if (platform === 'darwin') mkdirSync(join(file, 'Contents', 'MacOS'), { recursive: true });
    writeFileSync(exe, '');
    let arg = '--zerozero-cli';
    if (platform !== 'linux') {
      await assert.rejects(discover(), /No bundled/);
      const resources = platform === 'darwin' ? join(file, 'Contents', 'Resources') : join(root, 'resources');
      const dir = join(resources, 'app.asar.unpacked', 'build', 'server');
      mkdirSync(dir, { recursive: true });
      arg = join(dir, 'zerozero.mjs');
      writeFileSync(arg, '');
    }
    await discover();
    assert.deepEqual(JSON.parse(io.messages[0]), {
      executable: exe, args: [arg], env: { ELECTRON_RUN_AS_NODE: '1' },
    });
    assert.deepEqual(io.launches, []);
  }
});
