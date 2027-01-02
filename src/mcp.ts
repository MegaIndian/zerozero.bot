// MCP (Model Context Protocol) server, so Claude Desktop, Claude Code or any MCP client
// can answer questions from your stream files. Two ways to connect:
//   - stdio:  node src/mcp-stdio.ts        (works even when the app isn't running)
//   - HTTP:   http://127.0.0.1:4777/mcp    (while the app is running; live counts are exact)
// Stats tools are read-only (ai-tools.ts); building tools (ai-build.ts) are logged with an undo.
// No dependencies: MCP is JSON-RPC 2.0.
import { AI_TOOLS, runTool, type AiTool } from './ai-tools.ts';
import { APP_ONLY_TOOLS, buildTools, CHANGING_TOOLS } from './ai-build.ts';
import { aiSettings } from './ask.ts';
import { timeZone } from './stats.ts';
import { obsTools } from './obs-tools.ts';
import { counterSummary } from './ai-setup.ts';
import { featureOn } from './settings.ts';

const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05'];

const INSTRUCTIONS =
  'Answers questions about this streamer\'s Twitch and YouTube streams from files saved on their computer: ' +
  'viewer counts every 30 seconds while live, and every chat message. ' +
  `Times are in the streamer's time zone (${timeZone()}). Call get_live_now first for the current time. ` +
  'Data exists only for times the zerozero.bot app was running. ' +
  'If the streamer opts in, it can also build chat commands (e.g. !youtube with their channel link), timed messages, on-stream text and alerts; ' +
  'every change is logged and can be undone in the app\'s Ask AI window. Use get_channel_info for the streamer\'s links and never invent a URL. ' +
  'OBS requires separate MCP permission. Only use tools currently listed.';

let automationApi: (op:string, input:any) => Promise<unknown> = async () => { throw new Error('Start the bot first.'); };
export function setAutomationApi(fn:typeof automationApi) { automationApi = fn; }
const automationTools: AiTool[] = ['schema','list','test','draft','rehearse'].map(op => ({
  name:'automation_'+op,
  description:({
    schema:'Read supported triggers, steps and examples before drafting.',
    list:'List automation names, IDs, triggers and enabled states.',
    test:'Simulate a draft against sample context without applying changes.',
    rehearse:'Simulate enabled automations for a sample event without running any live effects. Requires Rehearsal.',
    draft:'Create a disabled automation draft for the streamer to review and enable.',
  } as Record<string,string>)[op],
  inputSchema:{type:'object',additionalProperties:false,
    properties:op === 'test' ? {draft:{type:'object'},context:{type:'object'}} : op === 'draft' ? {draft:{type:'object'}} :
      op === 'rehearse' ? {event:{type:'object'}} : {},
    required:['test','draft'].includes(op) ? ['draft'] : op === 'rehearse' ? ['event'] : []},
  run:args => automationApi(op,args),
}));
const listCounters: AiTool = {
  name: 'list_counters',
  description: 'Read counter totals and current stream counts without change history or OBS bindings.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  run: async () => ({ counters: counterSummary() }),
};

function tools(): AiTool[] {
  if (!aiSettings().mcpCanBuild) return AI_TOOLS;
  const commands = featureOn('commands');
  const builders = buildTools(() => 'an AI app (MCP)').filter(tool =>
    commands || !['list_commands', 'create_command', 'update_command', 'delete_command',
      'create_timed_message', 'update_timed_message', 'delete_timed_message'].includes(tool.name));
  return [...AI_TOOLS, ...builders, ...(aiSettings().mcpCanControlObs && featureOn('obs') ? obsTools() : []),
    ...(commands && featureOn('counters') ? [listCounters] : []),
    ...(featureOn('automations') ? automationTools : [])];
}

export interface McpOptions {
  /** stdio mode: sends calls that need the running app to it. */
  forward?: (req: Request) => Promise<object>;
}

export interface Request {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: any;
}

const ok = (id: Request['id'], result: unknown) => ({ jsonrpc: '2.0' as const, id, result });
const fail = (id: Request['id'], code: number, message: string) => ({ jsonrpc: '2.0' as const, id: id ?? null, error: { code, message } });

async function handleOne(req: Request, opts: McpOptions): Promise<object | null> {
  if (!req || req.jsonrpc !== '2.0' || typeof req.method !== 'string') return fail(null, -32600, 'Invalid request');
  const isNotification = req.id === undefined;
  switch (req.method) {
    case 'initialize': {
      const asked = String(req.params?.protocolVersion ?? '');
      return ok(req.id, {
        protocolVersion: SUPPORTED.includes(asked) ? asked : SUPPORTED[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'zerozero-bot', title: 'zerozero.bot', version: '0.1.0' },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return ok(req.id, {});
    case 'tools/list':
      return ok(req.id, {
        tools: tools().map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: CHANGING_TOOLS.has(t.name) || t.name === 'automation_draft'
            ? { readOnlyHint: false, destructiveHint: t.name.startsWith('delete_'), openWorldHint: false }
            : { readOnlyHint: true, openWorldHint: false },
        })),
      });
    case 'tools/call': {
      const name = String(req.params?.name ?? '');
      if ((APP_ONLY_TOOLS.has(name) || name === listCounters.name || automationTools.some(t => t.name === name)) && opts.forward) return opts.forward(req);
      const { ok: success, text } = await runTool(name, req.params?.arguments ?? {}, tools());
      if (!success && text.startsWith('Unknown tool')) return fail(req.id, -32602, text);
      return ok(req.id, { content: [{ type: 'text', text }], isError: !success });
    }
    default:
      if (isNotification) return null; // notifications/initialized and friends need no answer
      return fail(req.id, -32601, `Method not found: ${req.method}`);
  }
}

/** Handles one JSON-RPC message (or a batch). Returns null when there's nothing to send back. */
export async function handleMcp(message: unknown, opts: McpOptions = {}): Promise<object | null> {
  if (Array.isArray(message)) {
    const out = (await Promise.all(message.map((m) => handleOne(m, opts)))).filter(Boolean);
    return out.length ? out : null;
  }
  return handleOne(message as Request, opts);
}
