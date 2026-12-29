// MCP over stdio: an MCP client starts this file and talks to it one JSON line at a time.
//   claude mcp add zerozero-bot -- node /path/to/zerozero-bot/src/mcp-stdio.ts
// Reads the same files the app saves, so it works even when the app isn't running.
// Only protocol messages go to stdout; anything else goes to stderr.
import { createInterface } from 'node:readline';
import { handleMcp, type Request } from './mcp.ts';
import { loadAiSettings } from './ask.ts';
import { loadFeatureChoices } from './settings.ts';

await loadAiSettings();
await loadFeatureChoices(); // which tools to offer (OBS only when it's on in the profile)

// Building commands goes through the running app, which owns the command list.
const APP = `http://127.0.0.1:${Number(process.env.PORT) || 4777}/mcp`;
async function forward(req: Request): Promise<object> {
  try {
    const res = await fetch(APP, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req) });
    return (await res.json()) as object;
  } catch {
    return {
      jsonrpc: '2.0',
      id: req.id ?? null,
      result: { content: [{ type: 'text', text: 'Start zerozero.bot first: commands are built through the running app.' }], isError: true },
    };
  }
}

console.log = console.error; // keep stdout clean for the protocol

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
const pending = new Set<Promise<void>>();
rl.on('line', (line) => {
  const job = answer(line).finally(() => pending.delete(job));
  pending.add(job);
});
// Finish answering everything already asked before exiting.
rl.on('close', () => Promise.all(pending).then(() => process.exit(0)));

async function answer(line: string) {
  if (!line.trim()) return;
  let message: unknown;
  try {
    message = JSON.parse(line.replace(/^\uFEFF/, '')); // PowerShell pipes add a byte-order mark
  } catch {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n');
    return;
  }
  // Desktop profiles can differ from the default profile loaded by stdio.
  // Let the running app advertise its actual enabled tools when available.
  if (message?.method === 'tools/list' && message.jsonrpc === '2.0') {
    const current = await forward(message) as {result?: {tools?: unknown[]}};
    if (Array.isArray(current.result?.tools)) {
      process.stdout.write(JSON.stringify(current) + '\n');
      return;
    }
  }
  const reply = await handleMcp(message, { forward });
  if (reply) process.stdout.write(JSON.stringify(reply) + '\n');
}
