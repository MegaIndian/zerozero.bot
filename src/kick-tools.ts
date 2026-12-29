import type { IncomingMessage, ServerResponse } from 'node:http';
import type { BotEvent } from './types.ts';

export interface KickContext {
  profile: string | null;
  channel: string;
  messages: BotEvent[];
  send: boolean;
}

interface Route {
  allowed: boolean;
  port: number;
  read: () => Promise<string>;
  context: () => KickContext;
}

export async function kickRoutes(req: IncomingMessage, res: ServerResponse, url: URL, route: Route) {
  const callback = url.pathname === '/kick/callback';
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Type', callback ? 'text/plain; charset=utf-8' : 'application/json');
  const reject = (code: number, reason: string) =>
    res.writeHead(code).end(callback ? reason : JSON.stringify({ error: reason }));
  if (callback ? req.method !== 'GET' : !route.allowed) return reject(403, 'Use the local Kick desk.');
  if (!route.context().profile) return reject(403, 'Enable Kick sending and moderation first.');
  try {
    const { kick } = await import('./kick-account.ts');
    if (callback) {
      await kick.callback(url, route.context);
      return res.writeHead(200).end('Kick connected. Close this tab and return to zerozero.bot.');
    }
    const body = JSON.parse(await route.read());
    const result = await kick.request(body, route.context, route.port);
    res.writeHead(200).end(JSON.stringify(result));
  } catch (error) {
    return reject(400, error instanceof Error && error.name === 'KickError'
      ? error.message : 'Kick could not confirm the request. Check the channel before trying again.');
  }
}
