import { randomUUID } from 'node:crypto';
import { auditLabel } from './deck-audit.ts';

const roles = ['owner','trusted','moderator','audience','custom'] as const;
export type DeckRole = typeof roles[number];

// Display metadata only. The selected controls define access.
export function deckRole(value:unknown, audience:boolean):DeckRole {
  return audience ? 'audience' : roles.find(role => role === value) ?? 'custom';
}

type Grant = { name:string; audience:boolean; confirmSensitive:boolean; expires:number|null };
type Control = { id:string; label:string; value?:string };
type Decision = 'Approval requested' | 'Approved' | 'Denied' | 'Approval expired' |
  'Approval cancelled' | 'Control unavailable';

export function createDeckApprovals<T extends Grant>(
  log:(grant:T, detail:Decision, label:string)=>void
) {
  const pending = new Map<string,{grant:T; key:string; label:string; value?:string; expires:number}>();

  function prune() {
    const now = Date.now();
    for (const [id,item] of pending) if (item.expires <= now) {
      pending.delete(id);
      log(item.grant,'Approval expired',auditLabel(item.label));
    }
  }

  function clear(grant?:T) {
    for (const [id,item] of pending) if (!grant || item.grant === grant) {
      pending.delete(id);
      log(item.grant,'Approval cancelled',auditLabel(item.label));
    }
  }

  function request(grant:T, control:Control) {
    if (grant.audience || !grant.confirmSensitive || !/^(action|twitch|count|alerts):/.test(control.id))
      return false;
    prune();
    // Repeated taps cannot extend the deadline or queue duplicate executions.
    for (const item of pending.values())
      if (item.grant === grant && item.key === control.id) return true;
    const expires = Math.min(Date.now()+60000, grant.expires ?? Infinity);
    pending.set(randomUUID(),{grant,key:control.id,label:control.label,value:control.value,expires});
    log(grant,'Approval requested',auditLabel(control.label));
    return true;
  }

  function list() {
    prune();
    return Array.from(pending, ([id,item]) => ({
      id, name:item.grant.name, control:item.label, expires:item.expires,
      ...(item.value ? {context:item.value.slice(0,300)} : {})
    }));
  }

  async function decide(id:string, approve:boolean, available:(grant:T)=>Control[],
    execute:(grant:T, control:Control)=>Promise<void>) {
    prune();
    const item = pending.get(id);
    if (!item) throw new Error('This request is no longer pending. Refresh the deck.');
    // Consume before calling any external code, including the authorization check.
    pending.delete(id);
    const {grant,key,label} = item;
    if (!approve) {
      log(grant,'Denied',auditLabel(label));
      return;
    }
    let control:Control|undefined;
    try {
      if (!grant.audience && grant.confirmSensitive)
        control = available(grant).find(c => c.id === key && c.label === label && c.value === item.value);
    } catch { /* A failed lookup cannot authorize an action. */ }
    if (!control || item.expires <= Date.now() || (grant.expires !== null && grant.expires <= Date.now())) {
      log(grant,'Control unavailable',auditLabel(label));
      throw new Error('This button is no longer available. Refresh the deck.');
    }
    log(grant,'Approved',auditLabel(label));
    await execute(grant,control);
  }

  return { request, list, decide, clear, prune };
}
