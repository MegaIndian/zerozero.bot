// The Voice window's routes (/api/voice...). server.ts has already checked the host and that
// the feature is on; changes also need `allowedChange` (same origin, JSON).
import type { IncomingMessage, ServerResponse } from 'node:http';
import { deleteTranscript, heard, saveSaving, saveVoice, transcriptDays, transcriptText, voiceState } from './voice.ts';
import { triggerState, viewerState, controlTriggers, stopAttempt, actionsState, deleteRule, setActionsOn, testRule, upsertRule } from './voice-actions.ts';
import { listPrograms } from './programs.ts';
import { openWindows, PRESS_KEYS } from './press-keys.ts';
import { minecraftState, runOnServer, saveMinecraft } from './minecraft.ts';

interface Tools {
  allowedChange: boolean;
  forbiddenRunning: () => boolean;
  readBody: () => Promise<string>;
  sendJson: (res: ServerResponse, status: number, body: unknown) => void;
}

export async function handleVoiceRoutes(req: IncomingMessage, res: ServerResponse, url: URL, { allowedChange, readBody, sendJson, forbiddenRunning }: Tools): Promise<boolean> {
  const path = url.pathname;
  if (path !== '/api/voice' && !path.startsWith('/api/voice/')) return false;
  const ok = (body: unknown) => { sendJson(res, 200, body); return true; };
  try {
    if (req.method === 'GET') {
      switch (path) {
        case '/api/voice':
          return ok({ voice: voiceState(), actions: actionsState(), minecraft: minecraftState(), keys: Object.keys(PRESS_KEYS) });
        case '/api/voice/triggers':
          return ok(triggerState(url.searchParams.has('edit')));
        case '/api/voice/viewer':
          res.setHeader('Cache-Control', 'no-store');
          return ok(viewerState());
        case '/api/voice/programs':
          return ok({ programs: await listPrograms() });
        case '/api/voice/windows':
          return ok({ windows: await openWindows().catch(() => []) });
        case '/api/voice/transcript':
          return ok({ days: await transcriptDays() });
        case '/api/voice/transcript/file': {
          const day = url.searchParams.get('day') ?? '';
          const text = await transcriptText(day);
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="transcript-${day}.txt"` });
          res.end(text);
          return true;
        }
      }
      sendJson(res, 404, { error: 'Unknown request.' });
      return true;
    }
    if (!allowedChange) {
      sendJson(res, 403, { error: 'Not allowed.' });
      return true;
    }
    const body = JSON.parse((await readBody()) || '{}');
    switch (path) {
      case '/api/voice/triggers':
        if (body?.op === 'start' && forbiddenRunning())
          throw new Error('Stop Forbidden words before starting a Voice triggers challenge.');
        return ok(await controlTriggers(body));
      case '/api/voice/heard':
        return ok(heard(body));
      case '/api/voice/settings':
        if (body.on === false) stopAttempt();
        return ok(await saveVoice(body));
      case '/api/voice/saving':
        return ok(await saveSaving(body));
      case '/api/voice/transcript/delete':
        return ok({ deleted: await deleteTranscript(String(body.day ?? '')), days: await transcriptDays() });
      case '/api/voice/actions/switch':
        await setActionsOn(body.on !== false);
        return ok(actionsState());
      case '/api/voice/actions/save':
        return ok({ rule: await upsertRule(body), ...actionsState() });
      case '/api/voice/actions/delete':
        await deleteRule(String(body.id ?? ''));
        return ok(actionsState());
      case '/api/voice/actions/test':
        return ok({ result: await testRule(String(body.id ?? ''), Number(body.delayMs) || 0), ...actionsState() });
      case '/api/voice/minecraft/save':
        return ok(await saveMinecraft(body));
      case '/api/voice/minecraft/test':
        return ok({ said: await runOnServer('list') });
    }
    sendJson(res, 404, { error: 'Unknown request.' });
  } catch (err) {
    sendJson(res, 400, { error: (err as Error).message });
  }
  return true;
}
