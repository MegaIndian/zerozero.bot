// Ask AI with a model running on your own computer (or another one on your network)
// instead of Claude: Ollama, LM Studio, llama.cpp, Jan, vLLM or anything else that
// speaks the OpenAI-style chat API with tool calls. Remote servers require explicit approval.
// Same tools as Claude and MCP (ai-tools.ts / ai-build.ts), so answers come from the same files.
// No dependencies: plain fetch to <server>/chat/completions.
import { runTool, type AiTool } from './ai-tools.ts';

/** Ready-made addresses for the common local model apps. */
export const LOCAL_PRESETS = {
  ollama: 'http://127.0.0.1:11434/v1',
  lmstudio: 'http://127.0.0.1:1234/v1',
  llamacpp: 'http://127.0.0.1:8080/v1',
  jan: 'http://127.0.0.1:1337/v1',
} as const;

export const DEFAULT_LOCAL_URL = LOCAL_PRESETS.ollama;

/** Accepts http(s) URLs only; drops a trailing slash and a pasted "/chat/completions". */
export function cleanLocalUrl(raw: unknown): string | null {
  const s = String(raw ?? '').trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.username || u.password || u.href.includes('?') || u.href.includes('#')) return null;
    return u.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function remoteModel(url: string): boolean {
  const host = new URL(url).hostname;
  return host !== '127.0.0.1' && host !== '[::1]' && host !== 'localhost';
}

/** Consent belongs to one normalized endpoint, never to all servers. */
export function approvedEndpoint(url: string, approval?: unknown): string {
  const endpoint = cleanLocalUrl(url);
  if (!endpoint) throw new Error('Enter an HTTP or HTTPS server address without credentials, a query or a fragment.');
  if (remoteModel(endpoint) && endpoint !== approval)
    throw new Error('Confirm this remote server in Ask AI before sending requests.');
  return endpoint;
}

/** Small local models can be slow, especially the first answer while the model loads. */
const TIMEOUT_MS = 180_000;

async function call(url: string, path: string, init: RequestInit = {}, timeout = TIMEOUT_MS): Promise<any> {
  let res: Response;
  try {
    res = await fetch(`${url}${path}`, {
      ...init,
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(timeout),
    });
  } catch (err) {
    if ((err as Error).name === 'TimeoutError') throw new Error('The local model took too long to answer. Try a smaller model.');
    throw new Error(`Could not reach the local model at ${url}. Is Ollama or LM Studio running with its server on?`);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = body?.error?.message ?? body?.error ?? `HTTP ${res.status}`;
    if (res.status === 404 && /model/i.test(String(msg))) throw new Error(`The local server does not have that model: ${msg}`);
    throw new Error(`Local model error: ${String(msg).slice(0, 300)}`);
  }
  return body;
}

/** Model names the local server offers, for the settings dropdown and the Test button. */
export async function listLocalModels(url: string, approval?: unknown): Promise<string[]> {
  const body = await call(approvedEndpoint(url, approval), '/models', { method: 'GET' }, 8000);
  const names = (Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : [])
    .map((m: any) => String(m?.id ?? m?.name ?? ''))
    .filter(Boolean);
  return [...new Set<string>(names)].sort();
}

/** Thinking models (Qwen, DeepSeek) put their reasoning in <think> tags; viewers shouldn't see it. */
const stripThinking = (s: string) => s.replace(/<think>[\s\S]*?(<\/think>|$)/gi, '').trim();

export interface LocalAskOptions {
  approvedRemoteUrl?: string;
  url: string;
  model: string;
  system: string;
  user: string;
  tools: AiTool[];
  maxIterations?: number;
  /** Called after each tool that ran without error, with its JSON output. */
  onToolResult?: (name: string, text: string) => void;
}

/**
 * One answer as JSON that fits `schema` (no tools). Asks the server for structured output
 * (Ollama, LM Studio and llama.cpp support json_schema); servers that ignore it still
 * usually send JSON because the prompt asks for it, and the caller checks it anyway.
 */
export async function askLocalJson(o: { url: string; approvedRemoteUrl?: string; model: string; system: string; user: string; schema: object; timeoutMs?: number }): Promise<unknown> {
  if (!o.model) throw new Error('Pick a local model first.');
  const body = await call(
    approvedEndpoint(o.url, o.approvedRemoteUrl),
    '/chat/completions',
    {
      method: 'POST',
      body: JSON.stringify({
        model: o.model,
        messages: [
          { role: 'system', content: o.system },
          { role: 'user', content: o.user },
        ],
        response_format: { type: 'json_schema', json_schema: { name: 'decision', strict: true, schema: o.schema } },
        stream: false,
        temperature: 0.1,
      }),
    },
    o.timeoutMs ?? 60_000,
  );
  const text = stripThinking(String(body?.choices?.[0]?.message?.content ?? ''));
  const json = text.match(/\{[\s\S]*\}/)?.[0];
  if (!json) throw new Error('The local model did not send back JSON.');
  try {
    return JSON.parse(json);
  } catch {
    throw new Error('The local model sent back broken JSON.');
  }
}

export async function askLocal(o: LocalAskOptions): Promise<{ text: string; stop: string }> {
  if (!o.model) throw new Error('Pick a local model in Ask AI → AI model first.');
  const tools = o.tools.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.inputSchema },
  }));
  const messages: any[] = [
    { role: 'system', content: o.system },
    { role: 'user', content: o.user },
  ];
  const max = o.maxIterations ?? 8;
  for (let i = 0; i < max; i++) {
    const body = await call(approvedEndpoint(o.url, o.approvedRemoteUrl), '/chat/completions', {
      method: 'POST',
      body: JSON.stringify({ model: o.model, messages, tools, stream: false, temperature: 0.2 }),
    });
    const choice = body?.choices?.[0];
    const msg = choice?.message;
    if (!msg) throw new Error('The local model sent back an empty reply.');
    const calls: any[] = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    if (!calls.length) return { text: stripThinking(String(msg.content ?? '')), stop: String(choice.finish_reason ?? 'stop') };

    messages.push({ role: 'assistant', content: msg.content ?? '', tool_calls: calls });
    for (const [n, c] of calls.entries()) {
      const name = String(c?.function?.name ?? '');
      let args: Record<string, unknown> = {};
      const rawArgs = c?.function?.arguments;
      try {
        args = typeof rawArgs === 'string' ? (rawArgs.trim() ? JSON.parse(rawArgs) : {}) : (rawArgs ?? {});
      } catch {
        args = {};
      }
      const r = await runTool(name, args, o.tools);
      if (r.ok) o.onToolResult?.(name, r.text);
      // Some servers (older Ollama) leave out the id; make one so the answer still pairs up.
      messages.push({ role: 'tool', tool_call_id: c?.id ?? `call_${i}_${n}`, name, content: r.ok ? r.text : `Error: ${r.text}` });
    }
  }
  return { text: '', stop: 'max_iterations' };
}
