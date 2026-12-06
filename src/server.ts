// Local server: serves the chat screen and streams chat to it.
// Listens on 127.0.0.1 only, so nothing outside this computer can reach it.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { loadSettings, saveSettings, dataDir, type Settings } from './settings.ts';
import { startTwitch } from './twitch.ts';
import { startYouTube } from './youtube.ts';
import type { BotEvent, ChatSource, Platform, StatusEvent, ViewersEvent } from './types.ts';

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT) || 4777;
const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const HISTORY_SIZE = 200;

const clients = new Set<ServerResponse>();
const history: BotEvent[] = [];
const lastStatus: Partial<Record<Platform, StatusEvent>> = {};
const lastViewers: Partial<Record<Platform, ViewersEvent>> = {};
let sources: ChatSource[] = [];
let settings: Settings = await loadSettings();

function emit(event: BotEvent) {
  if (event.type === 'status') lastStatus[event.platform] = event;
  else if (event.type === 'viewers') lastViewers[event.platform] = event;
  else {
    history.push(event);
    if (history.length > HISTORY_SIZE) history.shift();
  }
  const data = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of clients) res.write(data);
}

function restartSources() {
  for (const s of sources) s.stop();
  for (const p of ['twitch', 'youtube'] as const) emit({ type: 'viewers', platform: p, count: null });
  sources = [startTwitch(settings.twitchChannel, emit), startYouTube(settings.youtubeChannel, emit)];
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

async function readBody(req: IncomingMessage): Promise<string> {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 10_000) throw new Error('too large');
  }
  return body;
}

/** Blocks other websites open in your browser from changing settings. */
function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  return !origin || origin === `http://${HOST}:${PORT}` || origin === `http://localhost:${PORT}`;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${HOST}`);
  try {
    if (url.pathname === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      for (const s of Object.values(lastStatus)) res.write(`data: ${JSON.stringify(s)}\n\n`);
      for (const v of Object.values(lastViewers)) res.write(`data: ${JSON.stringify(v)}\n\n`);
      for (const e of history) res.write(`data: ${JSON.stringify(e)}\n\n`);
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
      req.on('close', () => {
        clearInterval(ping);
        clients.delete(res);
      });
      return;
    }

    if (url.pathname === '/api/settings') {
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(settings));
        return;
      }
      if (req.method === 'POST') {
        if (!sameOrigin(req)) {
          res.writeHead(403).end();
          return;
        }
        const body = JSON.parse(await readBody(req));
        settings = {
          twitchChannel: String(body.twitchChannel ?? '').trim().slice(0, 200),
          youtubeChannel: String(body.youtubeChannel ?? '').trim().slice(0, 300),
        };
        await saveSettings(settings);
        history.length = 0;
        restartSources();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(settings));
        return;
      }
    }

    // Static files from public/
    const file = normalize(join(PUBLIC_DIR, url.pathname === '/' ? 'index.html' : url.pathname));
    if (!file.startsWith(normalize(PUBLIC_DIR))) {
      res.writeHead(403).end();
      return;
    }
    const content = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(content);
  } catch {
    if (!res.headersSent) res.writeHead(404);
    res.end();
  }
});

function openBrowser(link: string) {
  if (process.argv.includes('--no-open')) return;
  const cmd =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', link]]
      : process.platform === 'darwin'
        ? ['open', [link]]
        : ['xdg-open', [link]];
  try {
    spawn(cmd[0] as string, cmd[1] as string[], { stdio: 'ignore', detached: true }).unref();
  } catch {
    /* no browser available; the link is printed below */
  }
}

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is busy. Is the app already running? Or start with PORT=4778 npm start`);
    process.exit(1);
  }
  throw err;
});

server.listen(PORT, HOST, () => {
  const link = `http://${HOST}:${PORT}`;
  console.log(`Open Stream Bot is running: ${link}`);
  console.log(`OBS overlay version: ${link}/?overlay=1`);
  console.log(`Settings are saved in: ${dataDir().replace(homedir(), '~')} (outside the project, never committed)`);
  restartSources();
  openBrowser(link);
});
