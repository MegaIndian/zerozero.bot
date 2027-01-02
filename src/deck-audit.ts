// Private owner history. Only server-selected fields enter the snapshot.
import { mkdirSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { append, defaults, filter, page, policy, preview, prune, setup, type Retention } from './deck-history.ts';

const limit = 250;
function trim(rows:AuditEntry[]) {
  let audience = 0;
  return rows.filter(row => !row.audience || ++audience <= 50).slice(0,limit);
}
const events = ['invite','pair','expired','revoked','stopped','relay disconnected','permissions','button'] as const;
const results = ['success','failed','denied','started'] as const;
export type AuditEntry = {
  time:number; session:string; name:string; public:boolean; audience:boolean;
  event:typeof events[number]; result:typeof results[number]; device?:string; control?:string; detail?:string;
};

// Labels are owner-defined. Omit links, credential-like strings and codes, and
// never use the controller's input, button value or thrown errors as labels.
export function auditLabel(text:string) {
  if (!text || /[\/\\@#=]|www\.|\w\.\w|\d{8}|[\w-]{24}|token|secret|password|bearer|oauth/i.test(text)) return 'Private label';
  return text.replace(/\s+/g,' ').trim().slice(0,80).trim() || 'Private label';
}

const details = new Set(['Session','Pending invite','Pairing locked','Incorrect code','Forgot device',
  'Try again later','Control unavailable','Not granted or unavailable','Busy','Approval requested',
  'Approved','Denied','Approval expired','Approval cancelled']);
function safeDetail(text:string) {
  if (details.has(text) || /^(?:\d+ ms|\d+h|No time limit)$/.test(text)) return true;
  // Older snapshots contain joined, sometimes truncated, owner labels.
  return /^(?:(?:\d+h|No time limit)\. Granted: |Added: .*\. Removed: )/.test(text)
    && !/[\/\\@#=]|www\.|\w\.\w|\d{8}|[\w-]{24}|token|secret|password|bearer|oauth|[\r\n]/i.test(text);
}

function valid(row:AuditEntry) {
  return row && Number.isSafeInteger(row.time) && row.time>=0 && row.time<=8640000000000000 && typeof row.session === 'string' && /^[a-f0-9]{24}$/.test(row.session)
    && typeof row.audience === 'boolean' && typeof row.public === 'boolean' && events.includes(row.event) && results.includes(row.result)
    && typeof row.name === 'string' && auditLabel(row.name) === row.name
    && (row.device === undefined || typeof row.device === 'string' && auditLabel(row.device) === row.device)
    && (row.control === undefined || typeof row.control === 'string' && auditLabel(row.control) === row.control)
    && (row.detail === undefined || typeof row.detail === 'string' && row.detail.length <= 512 && safeDetail(row.detail))
    && Object.keys(row).every(k => ['time','session','name','public','audience','event','result','control','detail','device'].includes(k));
}

function legacyFile(path:string) {
  try {
    if (statSync(path).size > 2_000_000) throw Error();
    const raw = readFileSync(path);
    return {raw,digest:createHash('sha256').update(raw).digest('hex')};
  } catch (err:any) {
    if (err.code !== 'ENOENT') throw err;
  }
}

function migrate(db:DatabaseSync,path?:string) {
  setup(db);
  const settings = db.prepare('SELECT * FROM settings WHERE id=1').get();
  const legacy = path && legacyFile(path);
  if (!settings) {
    if (legacy) {
      const data = JSON.parse(legacy.raw.toString('utf8'));
      if (!Array.isArray(data) || !data.every(valid)) throw Error();
      append(db,data.reverse());
    }
    db.prepare('INSERT INTO settings VALUES(1,?,?,?)').run(defaults.privateDays,defaults.publicDays,legacy ? legacy.digest : null);
  } else if (legacy && settings.legacy !== legacy.digest) {
    // Never overwrite or silently discard a different snapshot from an older client.
    throw Error();
  }
  return legacy;
}

export function openDeckAudit(dir?:string) {
  const file = dir && join(dir,'deck-audit.json');
  let memory:DatabaseSync | undefined;
  let retention = {...defaults};
  let recent:AuditEntry[] = [];
  let saved = true;
  const pending:AuditEntry[] = [];
  function expirePreview(now:number) {
    recent = recent.filter(row=>{
      const days = row.audience ? retention.publicDays : retention.privateDays;
      return !days || row.time >= now-days*86400000;
    });
  }

  // Keep writes synchronous through shutdown. Close disk handles between operations
  // so a profile can move or be switched while an earlier press finishes.
  function run<T>(read:(db:DatabaseSync)=>T,change?:Retention) {
    let db:DatabaseSync | undefined;
    try {
      if (dir) mkdirSync(dir,{recursive:true,mode:0o700});
      db = dir ? new DatabaseSync(join(dir,'deck-audit.sqlite')) : (memory ??= new DatabaseSync(':memory:'));
      db.exec('PRAGMA secure_delete=ON; BEGIN IMMEDIATE');
      const legacy = migrate(db,file);
      const stored = db.prepare('SELECT privateDays,publicDays FROM settings WHERE id=1').get();
      const previous = policy({privateDays:Number(stored?.privateDays),publicDays:Number(stored?.publicDays),confirm:true});
      append(db,pending);
      const now = Date.now();
      prune(db,previous,now);
      if (change) {
        db.prepare('UPDATE settings SET privateDays=?,publicDays=? WHERE id=1').run(change.privateDays,change.publicDays);
        prune(db,change,now);
      }
      const result = read(db);
      db.exec('COMMIT');
      pending.length = 0;
      retention = previous;
      if (change) {
        expirePreview(now);
        retention = change;
        expirePreview(now);
      }
      saved = true;
      // Import and fingerprint commit together. If interrupted, retry cleanup only.
      if (legacy && file) {
        try {
          if (legacyFile(file)?.digest === legacy.digest) unlinkSync(file);
          else saved = false;
        } catch { saved = false; }
      }
      return result;
    } catch {
      try { db?.exec('ROLLBACK'); } catch {}
      saved = false;
      throw Error('Could not open or save deck history. Check the profile folder and free disk space.');
    } finally {
      if (dir) db?.close();
    }
  }

  function query(input:Parameters<typeof filter>[0]={},change?:Retention) {
    const criteria = filter(input);
    const result = run(db=>{
      const result = page(db,criteria);
      if (!result.rows.every(valid)) throw Error();
      return result;
    },change);
    return {...result,retention:{...retention},auditSaved:saved};
  }
  return {
    dir,
    query:(input:Parameters<typeof filter>[0]={})=>query(input),
    setRetention:(input:Parameters<typeof policy>[0])=>query({},policy(input)),
    state() {
      try {
        recent = run(db=>{
          const rows = preview(db);
          if (!rows.every(valid)) throw Error();
          return rows;
        });
      } catch { expirePreview(Date.now()); }
      return {audit:recent.map(row=>({...row})),auditSaved:saved,retention:{...retention}};
    },
    record(row:AuditEntry) {
      if (!valid(row)) return;
      pending.push({...row});
      recent = trim([{...row},...recent]);
      // A storage failure must never prevent a stop or change a press result.
      try { run(()=>{}); } catch {}
    }
  };
}
