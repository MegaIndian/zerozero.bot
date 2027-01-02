import { isDeepStrictEqual } from 'node:util';
import { reply, review, simple } from '../public/migration.js';
import { cleanCommand, listCommands, prepareCommandImport } from './commands.ts';
import { type createAutomations } from './automations.ts';
import { commitImport } from './migration-store.ts';
import { featureOn, profileDataDir } from './settings.ts';
import { counterTriggers } from './counters.ts';
import { type pluginStore } from './plugins.ts';

const invalid = 'Invalid selection. Preview the export again.';

// Accept only the exact disabled conversions the preview can produce. In particular,
// never pass arbitrary steps, IDs, aliases or permissions through to the editors.
function conversion(row: any) {
  if (!row || !simple(row.name) || !row.name.trim() || row.name.length > 60 ||
      row.name.trim() !== row.name || (typeof row.command?.trigger !== 'string' && !row.draft))
    throw new Error(invalid);
  const expected = row.command
    ? reply(row.name, row.command.trigger, row.command.response, row.command.cooldownSeconds)
    : reply(row.name, undefined, row.draft.steps?.[0]?.text);
  if ('reason' in expected || !isDeepStrictEqual(expected, row)) throw new Error(invalid);
  return row;
}

export function migration(profile: string, actions: ReturnType<typeof createAutomations>,
                          plugins: ReturnType<typeof pluginStore>, body?: any) {
  if (!featureOn('migration')) throw new Error('Turn on imports in this profile first.');
  const { revision, actions: rules } = actions.state();
  const commands = featureOn('commands');
  const automations = featureOn('automations');
  const words = commands ? [
    ...listCommands(), ...counterTriggers(),
    ...plugins.state().plugins.flatMap(p => p.manifest.command ? [p.manifest.command] : []),
    ...rules.flatMap(a => a.trigger.type === 'command' ? [{ trigger: a.trigger.value!.trim() }] : []),
  ].map(c => ({ trigger: c.trigger, aliases: 'aliases' in c ? c.aliases : [] })) : undefined;
  const inventory = { profile, revision, commands: words,
    actions: automations ? rules.map(a => ({ name: a.name })) : undefined };
  if (body === undefined) return inventory;
  if (body?.profile !== profile || body.revision !== revision)
    throw new Error('The profile or automations changed. Preview the export again.');
  if (!Array.isArray(body.rows) || !body.rows.length || body.rows.length > 500) throw new Error(invalid);
  const rows = review(body.rows.map(conversion), inventory);
  if (rows.some(row => row.reason)) throw new Error('Check for conflicts or disabled features and preview again.');
  const additions = rows.filter(row => row.command).map(row => cleanCommand(row.command));
  const drafts = rows.filter(row => row.draft).map(row => row.draft);
  const changes = [];
  if (additions.length) changes.push(prepareCommandImport(additions));
  if (drafts.length) changes.push(actions.prepareImport(drafts));
  commitImport(profileDataDir(), profile, changes);
  return { saved: rows.length };
}
