// The read-only questions an AI can ask about your streams. One list, used three ways:
//   - the MCP server (Claude Desktop, Claude Code, any MCP client): src/mcp.ts
//   - the local HTTP API: GET /api/stats/<tool name>?arg=value
//   - Ask AI and the !ask chat command: src/ask.ts
// Every tool only reads files this app saved on this computer.
import { chatStats, liveNow, listStreams, searchChat, viewerActivity, viewersAt, viewerStats } from './stats.ts';

export interface AiTool {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
    additionalProperties: false;
  };
  run(args: Record<string, unknown>): Promise<unknown>;
}

const TIME_HELP =
  'An ISO time in the streamer\'s local time zone (e.g. "2026-12-05T21:00"), a date ("2026-12-05"), ' +
  'or words: "now", "today", "yesterday", "this hour", "this week", "this month", "2h ago", "30m ago", "7d ago".';
const time = (what: string) => ({ type: 'string', description: `${what}. ${TIME_HELP}` });
const platform = {
  type: 'string',
  enum: ['total', 'twitch', 'youtube'],
  description: 'Which platform. "total" (default) adds Twitch and YouTube together.',
};

export const AI_TOOLS: AiTool[] = [
  {
    name: 'get_live_now',
    description:
      'Current time and time zone, whether the stream is live right now, and live viewer counts on Twitch, YouTube and in total. ' +
      'Call this first when a question says "now", "this hour", "today" or "tonight" so you know the current time.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: () => liveNow(),
  },
  {
    name: 'get_viewers_at',
    description:
      'Viewer counts at one moment (Twitch, YouTube and total), e.g. "how many viewers did I have at 9 PM?". ' +
      'If the stream was not live then, says so and gives the nearest counts before and after.',
    inputSchema: {
      type: 'object',
      properties: { time: time('The moment to look up') },
      required: ['time'],
      additionalProperties: false,
    },
    run: (a) => viewersAt(a.time),
  },
  {
    name: 'get_viewer_stats',
    description:
      'Average, peak (with when) and lowest viewer counts over a time range, plus a breakdown per 5 min, 15 min, hour or day. ' +
      'Use for "average viewers this hour", "peak viewers yesterday", "how did viewers change over tonight\'s stream".',
    inputSchema: {
      type: 'object',
      properties: {
        from: time('Start of the range (default: 24 hours before "to")'),
        to: time('End of the range (default: now)'),
        platform,
        bucket: { type: 'string', enum: ['5m', '15m', 'hour', 'day'], description: 'Breakdown size (default picks one from the range length).' },
      },
      additionalProperties: false,
    },
    run: (a) => viewerStats(a),
  },
  {
    name: 'list_streams',
    description:
      'Past streams, newest first, found from saved viewer counts: start, end, length, average and peak viewers per platform, chat messages and unique chatters. ' +
      'Use for "how did my last stream do", "compare my streams this week", "longest stream this month".',
    inputSchema: {
      type: 'object',
      properties: {
        from: time('Only streams after this (default: 30 days ago)'),
        to: time('Only streams before this (default: now)'),
        limit: { type: 'integer', minimum: 1, maximum: 50, description: 'How many streams (default 10).' },
      },
      additionalProperties: false,
    },
    run: (a) => listStreams(a),
  },
  {
    name: 'get_chat_stats',
    description:
      'Chat totals for a time range: messages per platform, unique chatters, top chatters, the busiest 5 minutes, and Super Chats / bits / subs / memberships.',
    inputSchema: {
      type: 'object',
      properties: {
        from: time('Start of the range (default: 24 hours before "to")'),
        to: time('End of the range (default: now)'),
        platform: { ...platform, enum: ['total','twitch','youtube','kick','tiktok'], description: 'Select one chat platform or total for all chats.' },
        top: { type: 'integer', minimum: 1, maximum: 50, description: 'How many top chatters (default 10).' },
      },
      additionalProperties: false,
    },
    run: (a) => chatStats(a),
  },
  {
    name: 'search_chat',
    description: 'Finds saved chat messages containing some words and/or sent by one viewer, newest first.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Words to look for (not case-sensitive).' },
        user: { type: 'string', description: 'Only messages from this viewer (display name, with or without @).' },
        from: time('Start of the range (default: 7 days before "to")'),
        to: time('End of the range (default: now)'),
        limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Most messages to return (default 25).' },
      },
      additionalProperties: false,
    },
    run: (a) => searchChat(a),
  },
  {
    name: 'get_viewer_activity',
    description:
      'One viewer\'s chat history: first and last time seen, message count, how many streams they chatted in, their Super Chats / bits, and recent messages. ' +
      'Use for "how long has X been watching", "how many messages have I sent".',
    inputSchema: {
      type: 'object',
      properties: {
        user: { type: 'string', description: 'The viewer\'s display name (with or without @).' },
        from: time('Start of the range (default: 1 year ago)'),
        to: time('End of the range (default: now)'),
      },
      required: ['user'],
      additionalProperties: false,
    },
    run: (a) => viewerActivity(a),
  },
];

/** Runs a tool (from the stats tools, or the list given) and returns its JSON answer, or a readable error. */
export async function runTool(
  name: string,
  args: Record<string, unknown> = {},
  tools: AiTool[] = AI_TOOLS,
): Promise<{ ok: boolean; text: string }> {
  const tool = tools.find((t) => t.name === name);
  if (!tool) return { ok: false, text: `Unknown tool "${name}".` };
  try {
    return { ok: true, text: JSON.stringify(await tool.run(args ?? {}), null, 1) };
  } catch (err) {
    return { ok: false, text: (err as Error).message };
  }
}
