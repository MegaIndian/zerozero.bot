// MCP over stdio: an MCP client starts this file and talks to it one JSON line at a time.
//   claude mcp add zerozero-bot -- node /path/to/zerozero-bot/src/mcp-stdio.ts
// Reads the same files the app saves, so it works even when the app isn't running.
// Only protocol messages go to stdout; anything else goes to stderr.
import { createInterface } from 'node:readline';
import { handleMcp } from './mcp.ts';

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
    message = JSON.parse(line);
  } catch {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n');
    return;
  }
  const reply = await handleMcp(message);
  if (reply) process.stdout.write(JSON.stringify(reply) + '\n');
}
