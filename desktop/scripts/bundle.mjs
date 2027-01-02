// Bundles the app's server (src/server.ts and friends) into one plain-JS file
// for Electron, and prepares the chat screen (public/) next to it.
// The server finds public/ at '../public/' from its own file, so the layout is:
//   build/server/server.mjs
//   build/public/...
import { build } from 'esbuild';
import { chmod, cp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const out = fileURLToPath(new URL('../build/', import.meta.url));

// The app's own dependencies (e.g. the Anthropic SDK) get bundled in.
if (!existsSync(root + 'node_modules')) execSync('npm ci --omit=dev', { cwd: root, stdio: 'inherit' });

await rm(out + 'server', { recursive: true, force: true });
await rm(out + 'public', { recursive: true, force: true });

// server.mjs runs inside the app; mcp-stdio.mjs is started by AI apps (Claude
// Desktop, LM Studio...) through the app's own Node (ELECTRON_RUN_AS_NODE=1).
// The setup CLI also runs with the desktop runtime, without a separate Node install.
const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
for (const [name, entry] of [
  ['server', 'src/server.ts'],
  ['mcp-stdio', 'src/mcp-stdio.ts'],
  ['zerozero', 'scripts/zerozero.mjs'],
]) {
  await build({
    entryPoints: [root + entry],
    outfile: out + `server/${name}.mjs`,
    bundle: true,
    define: name === 'zerozero' ? { ZZB_DESKTOP_VERSION: JSON.stringify(version) } : {},
    platform: 'node',
    format: 'esm',
    target: 'node22',
    minifyWhitespace: true,
    minifySyntax: true,
    logLevel: 'warning',
    // Some bundled packages use require(); give ESM output a working one.
    banner: { js: "import { createRequire as __zzbRequire } from 'node:module'; const require = __zzbRequire(import.meta.url);" },
  });
}
// The AppImage runtime mounts a different directory on every run.
const launcher = await readFile(new URL('./AppRun', import.meta.url), 'utf8');
await writeFile(out + 'AppRun', launcher.replaceAll('\r\n', '\n'));
await chmod(out + 'AppRun', 0o755);

// Keep each script separate. The pages share globals and rely on script order.
const assets = root + 'public/';
const isCode = path => /\.(js|css)$/.test(path);
await cp(assets, out + 'public', { recursive: true, filter: path => !isCode(path) });
await build({
  entryPoints: (await readdir(assets, { recursive: true })).filter(isCode).map(file => assets + file),
  outbase: assets,
  outdir: out + 'public',
  minify: true,
  charset: 'utf8',
});
console.log('Bundled the server into desktop/build/');
