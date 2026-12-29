(() => {
  const invite = location.hash.slice(1);
  const key = 'deck-'+invite;
  const form = document.querySelector('form');
  const code = form.querySelector('input');
  const grid = document.querySelector('section');
  const status = document.querySelector('p');
  const title = document.querySelector('h1');
  const inbox = document.querySelector('aside');
  let latest;
  let token = sessionStorage.getItem(key), busy = false, clipping = false;
  async function call(action, extra = {}) {
    const response = await fetch('/'+action, {method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer '+(token || '')},
      body:JSON.stringify({invite,...extra})});
    if (!response.ok) {
      if (action === 'state' && response.status === 403) { token = ''; sessionStorage.removeItem(key); }
      throw new Error('Check the code or ask the streamer for a new invite.');
    }
    return response.json();
  }
  async function sync(id) {
    const clip = id?.startsWith('twitch:clip:');
    if (busy || !token || (clip && clipping)) return;
    if (clip) clipping = true;
    else busy = true;
    try {
      const state = await call(id ? 'press' : 'state', {id});
      if (!token) return;
      if (clip) {
        status.textContent = 'Clip created.';
        return;
      }
      form.hidden = true;
      title.textContent = state.name;
      if (state.messages?.[0]?.time !== latest) {
        latest = state.messages?.[0]?.time;
        inbox.replaceChildren(...(state.messages || []).map(item=>{
          const p = document.createElement('p');
          p.textContent = new Date(item.time).toLocaleTimeString()+' · '+item.text;
          return p;
        }));
      }
      grid.replaceChildren(...state.controls.map(c => {
        const b = document.createElement('button');
        b.disabled = clipping && c.id.startsWith('twitch:clip:');
        b.textContent = c.label + (c.value != null ? ' · '+c.value : '');
        b.onclick = async () => {
          if (busy) return;
          if (c.id.startsWith('twitch:') && !confirm('Confirm Twitch action\n'+b.textContent)) return;
          b.disabled = true; status.textContent = 'Running…';
          await sync(c.id);
          b.disabled = false;
        };
        return b;
      }));
      status.textContent = (clipping ? 'Creating clip… ' : '')+(id ? 'Done · ' : '')+'Paired until '+new Date(state.expires).toLocaleTimeString();
    } catch {
      if (id && token) {
        status.textContent = 'Could not confirm this action. Check before retrying.';
        if (!clip) void call('state').catch(() => {
          if (!token) { grid.replaceChildren(); inbox.replaceChildren(); status.textContent = 'Access expired or revoked.'; }
        });
        return;
      }
      grid.replaceChildren();
      inbox.replaceChildren();
      latest = undefined;
      status.textContent = id ? 'Could not confirm this action. Check before retrying.' :
        token ? 'Disconnected. Reconnecting…' : 'Access expired or revoked. Ask for a fresh invitation.';
    } finally {
      if (clip) clipping = false;
      else busy = false;
    }
  }
  form.onsubmit = async e => {
    e.preventDefault();
    form.querySelector('button').disabled = true;
    try {
      token = (await call('pair', {code:code.value})).token;
      sessionStorage.setItem(key,token);
      code.value = '';
      await sync();
    } catch (err) { status.textContent = err.message; }
    finally { form.querySelector('button').disabled = false; }
  };
  if (token) { form.hidden = true; sync(); }
  window.addEventListener('online',()=>sync());
  document.addEventListener('visibilitychange',()=>{if (!document.hidden) sync();});
  setInterval(() => { if (!document.hidden) sync(); }, 6000);
})();
