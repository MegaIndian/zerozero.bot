import type { DatabaseSync } from 'node:sqlite';
import type { AuditEntry } from './deck-audit.ts';

export type Retention = {privateDays:number; publicDays:number};
export const defaults:Retention = {privateDays:90,publicDays:90};
const choices = [7,30,90,180,365,0];

export function policy({privateDays,publicDays,confirm}:Retention & {confirm?:boolean}) {
  if (!choices.includes(privateDays) || !choices.includes(publicDays))
    throw Error('Choose a history duration for both groups.');
  if (confirm !== true) throw Error('Confirm the history change before removing older entries.');
  return {privateDays,publicDays};
}

type Filter = {q?:string; scope?:string; from?:number; to?:number; cursor?:number};
export function filter({q='',scope='all',from=0,to=Number.MAX_SAFE_INTEGER,cursor=Number.MAX_SAFE_INTEGER}:Filter) {
  if (typeof q !== 'string' || q.length > 512 || !['all','private','public'].includes(scope)
      || ![from,to,cursor].every(n=>Number.isSafeInteger(n) && n>=0) || from>=to || !cursor)
    throw Error('Check the history search, dates and page.');
  return {q:q.trim().toLowerCase(),scope,from,to,cursor};
}

export function setup(db:DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK(id=1), privateDays INTEGER, publicDays INTEGER, legacy TEXT
    );
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, time INTEGER NOT NULL, audience INTEGER NOT NULL,
      entry TEXT NOT NULL, search TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS expiry ON events(audience,time);
    CREATE INDEX IF NOT EXISTS recent ON events(audience,id);
  `);
}

export function append(db:DatabaseSync,rows:AuditEntry[]) {
  if (!rows.length) return;
  const insert = db.prepare('INSERT INTO events(time,audience,entry,search) VALUES(?,?,?,?)');
  for (const row of rows) {
    const search = [row.name,row.device,row.session,row.control,row.event,row.result,row.detail].join(' ').toLowerCase();
    insert.run(row.time,Number(row.audience),JSON.stringify(row),search);
  }
}

export function prune(db:DatabaseSync,retention:Retention,now:number) {
  // Named moderators on internet links are private. Only audience links are public.
  const remove = db.prepare('DELETE FROM events WHERE audience=? AND time<?');
  for (const [audience,days] of [retention.privateDays,retention.publicDays].entries()) {
    if (days) remove.run(audience,now-days*86400000);
  }
}

export function preview(db:DatabaseSync) {
  return db.prepare(`
    SELECT entry,id FROM (SELECT entry,id FROM events WHERE audience=0 ORDER BY id DESC LIMIT 250)
    UNION ALL
    SELECT entry,id FROM (SELECT entry,id FROM events WHERE audience=1 ORDER BY id DESC LIMIT 50)
    ORDER BY id DESC LIMIT 250
  `).all().map(row=>JSON.parse(String(row.entry)) as AuditEntry);
}

export function page(db:DatabaseSync,{q,scope,from,to,cursor}:ReturnType<typeof filter>) {
  // A new event between pages cannot shift the cursor. Never reuse a pruned id.
  const audience = scope==='all' ? '' : scope==='public' ? 'AND audience=1' : 'AND audience=0';
  const found = db.prepare(`
    SELECT id,entry FROM events WHERE id<? AND time>=? AND time<? ${audience}
    AND instr(search,?)>0 ORDER BY id DESC LIMIT 101
  `).all(cursor,from,to,q);
  return {
    rows:found.slice(0,100).map(row=>JSON.parse(String(row.entry)) as AuditEntry),
    nextCursor:found.length>100 ? Number(found[99].id) : null
  };
}
