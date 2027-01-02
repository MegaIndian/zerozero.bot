// HTTP routes for the AI features, kept out of server.ts:
//   GET  /api/stats                 list of stats tools and their inputs
//   GET  /api/stats/<tool>?a=b      run one read-only stats tool (same tools as MCP)
//   POST /mcp                       MCP over HTTP (JSON responses, no sessions)
//   GET  /api/ai                    Ask AI status (never returns the key)
//   POST /api/ai/ask                {question} -> {answer, changes}
//   GET  /api/ai/changes            what the AI built or changed, newest first
//   POST /api/ai/undo               {id} puts one change back
//   POST /api/ai/settings           change Ask AI settings
//   POST /api/ai/key                {key} saves the Anthropic key to the password store
//   POST /api/ai/key/remove         forgets it
//   POST /api/ai/local-models       {url} lists the models a local server (Ollama, LM Studio) offers
// Changes need a same-origin JSON POST (see server.ts), so other websites can't use them.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { AI_TOOLS, runTool } from './ai-tools.ts';
import { handleMcp } from './mcp.ts';
import { listChanges, undoChange } from './ai-build.ts';
import { featureOn } from './settings.ts';
import { openLogin } from './chatgpt-login.ts';
import { codex } from './codex.ts';
import { askSpeech, aiSettings, aiStatus, ask, removeApiKey, restoreCodex, saveAiSettings, saveApiKey } from './ask.ts';
import { cleanLocalUrl, listLocalModels, LOCAL_PRESETS } from './local-llm.ts';

interface Helpers {
  historyChanged?: () => void;
  allowedChange: boolean;
  sameOrigin: boolean;
  readBody: () => Promise<string>;
  sendJson: (res: ServerResponse, status: number, body: unknown) => void;
}

const NUMERIC = new Set(['limit', 'top']);

/** Returns true when it handled the request. */
export async function handleAiRoutes(req: IncomingMessage, res: ServerResponse, url: URL, h: Helpers): Promise<boolean> {
  const path = url.pathname;

  if (path === '/api/stats' && req.method === 'GET') {
    h.sendJson(res, 200, { tools: AI_TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    return true;
  }

  if (path.startsWith('/api/stats/') && req.method === 'GET') {
    const args: Record<string, unknown> = {};
    for (const [k, v] of url.searchParams) args[k] = NUMERIC.has(k) ? Number(v) : v;
    const r = await runTool(decodeURIComponent(path.slice('/api/stats/'.length)), args);
    if (r.ok) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(r.text);
    } else {
      h.sendJson(res, r.text.startsWith('Unknown tool') ? 404 : 400, { error: r.text });
    }
    return true;
  }

  if (path === '/mcp') {
    // MCP clients send no Origin header; browsers on other sites do, and are refused.
    if (!h.sameOrigin) {
      h.sendJson(res, 403, { error: 'Not allowed.' });
      return true;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST' }).end();
      return true;
    }
    let message: unknown;
    try {
      message = JSON.parse(await h.readBody());
    } catch {
      h.sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return true;
    }
    const reply = await handleMcp(message);
    if (reply) h.sendJson(res, 200, reply);
    else res.writeHead(202).end();
    return true;
  }

  if (path === '/api/ai/changes' && req.method === 'GET') {
    h.sendJson(res, 200, { changes: await listChanges() });
    return true;
  }

  if (path === '/api/ai' && req.method === 'GET') {
    // How to connect an MCP client (shown in Ask AI → Connect AI apps).
    // The desktop app runs its bundled copy of mcp-stdio with its own built-in Node.
    const desktopScript = process.env.ZZB_MCP_SCRIPT;
    const mcp = {
      url: `http://${req.headers.host}/mcp`,
      command: process.execPath,
      args: [desktopScript ?? fileURLToPath(new URL('./mcp-stdio.ts', import.meta.url))],
      ...(desktopScript ? { env: { ELECTRON_RUN_AS_NODE: '1' } } : {}),
    };
    h.sendJson(res, 200, { ...aiStatus(), mcp, localPresets: LOCAL_PRESETS });
    return true;
  }

  if (path.startsWith('/api/ai/')) {
    if (!h.allowedChange) {
      h.sendJson(res, 403, { error: 'Not allowed.' });
      return true;
    }
    const body = JSON.parse((await h.readBody()) || '{}');
    try {
      switch (path) {
        case '/api/ai/transcript':
          h.sendJson(res, 200, { answer: await askSpeech(String(body.question ?? '').trim()) });
          return true;
        case '/api/ai/codex': {
          if (!featureOn('codex') && body.action !== 'logout') throw new Error('Enable ChatGPT through Codex in Features first.');
          res.setHeader('Cache-Control', 'no-store');
          let authUrl = null;
          if (body.action === 'login') authUrl = await codex.login();
          else if (body.action === 'logout') await codex.logout();
          else if (body.action === 'status') await codex.status();
          else throw new Error('Unknown sign-in action.');
          const opened = authUrl ? await openLogin(authUrl) : false;
          h.sendJson(res, 200, { ...aiStatus(), authUrl, opened });
          return true;
        }
        case '/api/ai/ask':
          h.sendJson(res, 200, await ask(String(body.question ?? '')));
          return true;
        case '/api/ai/undo':
          h.sendJson(res, 200, { change: await undoChange(String(body.id ?? '')) });
          return true;
        case '/api/ai/settings':
          const before = aiSettings().saveChat;
          await saveAiSettings(body);
          if (before !== aiSettings().saveChat) h.historyChanged?.();

          if (body.provider === 'codex' && !codex.ready) await restoreCodex();
          h.sendJson(res, 200, aiStatus());
          return true;
        case '/api/ai/key':
          await saveApiKey(body.key);
          h.sendJson(res, 200, aiStatus());
          return true;
        case '/api/ai/local-models': {
          const url = body.url === undefined ? aiSettings().localUrl : cleanLocalUrl(body.url);
          if (!url) throw new Error('Type the local server address, e.g. http://127.0.0.1:11434/v1');
          h.sendJson(res, 200, { url, models: await listLocalModels(url, body.approvedRemoteUrl) });
          return true;
        }
        case '/api/ai/key/remove':
          await removeApiKey();
          h.sendJson(res, 200, aiStatus());
          return true;
      }
    } catch (err) {
      h.sendJson(res, 400, { error: (err as Error).message });
      return true;
    }
    h.sendJson(res, 404, { error: 'Unknown request.' });
    return true;
  }

  return false;
}
