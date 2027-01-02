import { createHash, randomBytes } from 'node:crypto';

const digest = (value:string) => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(32).toString('hex');
const lifetime = 5 * 60000;

// One browser per invite. Only a digest of the renewal credential remains here.
// Overlapping access tokens let multiple tabs renew independently.
export function pairDevice(id:string, secure:boolean, remember:boolean, expires:number|null) {
  const credential = secret();
  const expected = digest(credential);
  const key = (secure ? '__Secure-' : '') + 'deck-' + id;
  const attributes = '; Path=/renew; HttpOnly; SameSite=Strict' + (secure ? '; Secure' : '');
  const maxAge = expires === null ? 34560000 : Math.ceil((expires-Date.now())/1000);
  const cookie = key+'='+credential+attributes+(remember ? '; Max-Age='+maxAge : '');
  const access = new Map<string,number>();
  function issue() {
    const now = Date.now();
    for (const [hash,end] of access) if (end <= now) access.delete(hash);
    if (access.size >= 64) access.delete(access.keys().next().value!);
    const token = secret();
    const until = Math.min(now+lifetime,expires ?? Infinity);
    access.set(digest('Bearer '+token),until);
    return {token,ttl:until-now};
  }
  const device = {
    trusted:false,
    clearCookie:key+'='+attributes+'; Max-Age=0',
    valid(header?:string) {
      return !!header && (access.get(digest(header)) ?? 0) > Date.now();
    },
    matches(header?:string) {
      return header?.split(';').some(part => {
        const item = part.trim();
        return item.startsWith(key+'=') && digest(item.slice(key.length+1)) === expected;
      });
    },
    renew() {
      device.trusted = remember;
      return {...issue(),remembered:remember};
    }
  };
  return {cookie,device,initial:issue()};
}

export type DeckDevice = ReturnType<typeof pairDevice>['device'];
