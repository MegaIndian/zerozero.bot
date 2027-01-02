#!/usr/bin/env node
// Standalone client for the server inside Zero Zero. No source imports or npm install.
import { parseArgs } from 'node:util';

// The bundled helper must talk to the same desktop version after an upgrade.
const bundled = typeof ZZB_DESKTOP_VERSION === 'string' ? ZZB_DESKTOP_VERSION : null;
const usage = [
  (bundled ? 'Zero Zero ' + bundled : 'node scripts/zerozero.mjs') + ' ACTION [--port 4777] [--json]',
  '  doctor | status                     Inspect channels, account states, OBS and permissions',
  '  setup --profile ID [--twitch LOGIN] [--youtube @HANDLE] [--replace]',
  '  starter --profile ID                Add a disabled !welcome command once',
  '  commands --profile ID               List commands',
  '  create --profile ID --trigger !word --response "Reply"   (starts disabled)',
  '  update --profile ID --trigger !word [--response "Reply"] [--enable | --disable]',
  '  counters --profile ID               Read totals and stream counts',
  'Use doctor first. Check the active profile ID. Setup preserves omitted channels.',
  'Enable channel setup in Features. Command management uses Ask AI > MCP build access.',
  'Only the streamer should sign in or connect OBS inside Zero Zero.',
].join('\n');

const actions = new Map([
  ['doctor', []], ['status', []], ['setup', ['twitch', 'youtube', 'replace']],
  ['starter', []], ['commands', []], ['counters', []],
  ['create', ['trigger', 'response']], ['update', ['trigger', 'response', 'enable', 'disable']],
]);

async function main() {
  const flags = ['json', 'help', 'replace', 'enable', 'disable'];
  const strings = ['port', 'profile', 'twitch', 'youtube', 'trigger', 'response'];
  const { values, positionals, tokens } = parseArgs({
    allowPositionals: true, tokens: true,
    options: Object.fromEntries([...flags, ...strings].map(key => [key, { type: flags.includes(key) ? 'boolean' : 'string' }])),
  });
  if (values.help || !process.argv.slice(2).length) return console.log(usage);
  const [action] = positionals;
  if (positionals.length !== 1 || !actions.has(action)) throw Error('Choose one action. See --help.');
  const allowed = ['profile', 'port', 'json', ...actions.get(action)];
  const seen = new Set();
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    if (!allowed.includes(token.name) || seen.has(token.name)) throw Error('Unexpected or repeated option. See --help.');
    seen.add(token.name);
  }
  const { port = process.env.PORT ?? '4777', json, profile, enable, disable, ...options } = values;
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) throw Error('Use a port from 1 to 65535.');
  const read = action === 'doctor' || action === 'status';
  if (!read && !profile) throw Error('Run doctor first and pass --profile ID.');
  if (enable && disable) throw Error('Choose either --enable or --disable.');
  if (enable || disable) options.enabled = !!enable;

  const url = 'http://127.0.0.1:' + port + '/api/ai-setup';
  async function request(body, endpoint = url) {
    let response;
    try {
      response = await fetch(endpoint, {
        redirect: 'error', signal: AbortSignal.timeout(8000),
        ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      });
    } catch {
      throw Error('Cannot reach Zero Zero on port ' + port + '. Check the running app and verify status before retrying.');
    }
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) throw Error(result?.error || 'Check the port and use a version with AI setup.');
    return result;
  }
  if (bundled) {
    const status = await request(null, new URL('/api/update', url));
    if (status.desktop !== true || status.current !== bundled)
      throw Error('Use the setup helper from the running desktop version.');
  }
  const info = await request();
  if (info.app !== 'zerozero.bot' || info.version !== 1) throw Error('Expected Zero Zero with AI setup.');
  if (profile !== undefined && profile !== info.profile) throw Error('Wrong profile. Check doctor and switch profiles in the app.');
  const result = read ? info : await request({ profile, action, ...options });
  console.log(JSON.stringify(result, null, json ? 0 : 2));
}

main().catch(error => {
  const message = error.code?.startsWith('ERR_PARSE_ARGS') ? 'Invalid arguments. See --help.' : error.message;
  if (process.argv.includes('--json')) console.log(JSON.stringify({ error: message }));
  else console.error(message);
  process.exitCode = 1;
});
