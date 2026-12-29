// Bundles the app's server (src/server.ts and friends) into one plain-JS file
// for Electron, and copies the chat screen (public/) next to it.
// The server finds public/ at '../public/' from its own file, so the layout is:
//   build/server/server.mjs
//   build/public/...
import { build } from 'esbuild';
import { cp, rm } from 'node:fs/promises';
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
for (const name of ['server', 'mcp-stdio']) {
  await build({
    entryPoints: [root + `src/${name}.ts`],
    outfile: out + `server/${name}.mjs`,
    bundle: true,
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
await cp(root + 'public', out + 'public', { recursive: true });
console.log('Bundled the server into desktop/build/');
