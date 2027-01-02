(() => {
  const audience = location.hash.startsWith('#public:');
  const invite = location.hash.slice(audience ? 8 : 1);
  const remember = document.querySelector('#remember');
  const forget = document.querySelector('#forget');
  const key = 'deck-'+invite;
  const form = document.querySelector('form');
  const code = form.querySelector('input');
  const grid = document.querySelector('section');
  const status = document.querySelector('[role="status"]');
  const title = document.querySelector('h1');
  const inbox = document.querySelector('aside');
  let latest, layout, polling = false, revision = 0;
  let token, busy = false, clipping = false;
  let ended = false, expires = null, remembered = false;
  let renewAt = 0, renewing, resuming = false, temporary = false, feedbackUntil = 0;
  const connected = () => !ended && (audience || !!token);
  function clearAccess(message) {
    ended = true;
    token = '';
    revision++;
    grid.replaceChildren();
    inbox.replaceChildren();
    forget.hidden = form.hidden = true;
    title.textContent = 'Deck closed';
    status.textContent = message;
  }
  const expired = () => expires !== null && expires <= Date.now();
  const closed = 'Access expired or revoked. Ask for a fresh link.';
  class Denied extends Error {}
  async function call(action, extra = {}) {
    const headers = {'Content-Type':'application/json'};
    if (!audience && token && action !== 'renew') headers.Authorization = 'Bearer ' + token;
    const response = await fetch('/'+action, {method:'POST', headers, signal:AbortSignal.timeout(30000),
      credentials:audience ? 'omit' : 'same-origin', redirect:'error',
      body:JSON.stringify({invite,...(audience && {audience:true}),...extra})});
    if (!response.ok) {
      // Relay errors can also be 403s. Only the controller can end a pairing.
      if (response.status === 403 && (await response.json()).error === 'Access denied or control unavailable.')
        throw new Denied('Check the code or ask the streamer for a new invite.');
      throw new Error('Could not connect. Check your connection.');
    }
    return response.json();
  }
  function accept(data) {
    if (ended) return;
    token = data.token;
    renewAt = Date.now()+data.ttl-Math.min(60000,data.ttl/5);
    remembered = data.remembered === true;
    form.hidden = true;
    forget.hidden = false;
  }
  function renew() {
    return renewing ||= call('renew').then(accept).finally(()=>{ renewing = undefined; });
  }
  forget.onclick = async () => {
    forget.disabled = true;
    try {
      await call('renew/forget');
      clearAccess('Forgot this device. Ask for a new invite to reconnect.');
    } catch {
      status.textContent = 'Could not confirm removal. Try again or ask the owner to revoke access.';
    } finally { forget.disabled = false; }
  };
  async function resume() {
    if (ended || resuming || connected()) return;
    form.hidden = true;
    resuming = true;
    try {
      await renew();
      await sync();
    } catch (err) {
      if (err instanceof Denied) {
        form.hidden = false;
        status.textContent = 'Enter your one-time code or ask for a fresh link.';
      } else status.textContent = 'Disconnected. Reconnecting…';
    } finally { resuming = false; }
  }
  async function sync(id) {
    const clip = id?.startsWith('twitch:clip:');
    if (!connected()) return;
    if (expired()) return clearAccess(closed);
    if (busy || (clip && clipping) || (!id && polling)) return;
    const version = id ? ++revision : revision;
    if (clip) clipping = true;
    else if (id) busy = true;
    else polling = true;
    try {
      if (!audience && !temporary && Date.now() >= renewAt) {
        try { await renew(); }
        catch (err) {
          if (err instanceof Denied) return clearAccess(closed);
          throw err;
        }
      }
      if (!connected()) return;
      let state;
      try { state = await call(id ? 'press' : 'state', {id}); }
      catch (err) {
        // A clock change or another tab may invalidate access before our timer.
        // Only a read may be retried. A press may already have taken effect.
        if (id || audience || temporary || ended || !(err instanceof Denied)) throw err;
        await renew();
        if (!connected()) return;
        state = await call('state');
      }
      if (!connected() || (!id && version !== revision)) return;
      expires = state.expires;
      if (expired()) return clearAccess(closed);
      if (state.pending) {
        feedbackUntil = Date.now()+10000;
        status.textContent = 'Sent to the streamer for approval.';
        return;
      }
      if (clip) {
        status.textContent = 'Clip created.';
        return;
      }
      form.hidden = true;
      title.textContent = state.name;
      if (!audience && state.messages?.[0]?.time !== latest) {
        latest = state.messages?.[0]?.time;
        inbox.replaceChildren(...(state.messages || []).map(item=>{
          const p = document.createElement('p');
          p.textContent = new Date(item.time).toLocaleTimeString()+' · '+item.text;
          return p;
        }));
      }
      // Keep touch targets and keyboard focus stable across unchanged polls.
      const controls = audience ? state.controls.filter(c =>
        ['sound:bell','sound:chime','sound:pop','sound:success'].includes(c.id) || /^signal:[0-3]$/.test(c.id)) : state.controls;
      const next = JSON.stringify(controls);
      if (layout !== next) grid.replaceChildren(...controls.map(c => {
        const b = document.createElement('button');
        if (c.id.startsWith('twitch:clip:')) b.dataset.clip = '';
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
      layout = next;
      if (!id && Date.now() < feedbackUntil) return;
      status.textContent = (!controls.length ? 'Waiting for controls or messages · ' : '') + (clipping ? 'Creating clip… ' : '')+(id ? 'Done · ' : '')+
        (audience ? 'Public deck · 3 seconds between presses' : remembered ? 'Paired · Device remembered' : 'Paired') +
        (expires === null ? ' · No time limit' : ' until ' + new Date(expires).toLocaleString()) +
        (temporary ? ' · Cookies blocked. Keep this tab open. Ask for a new invite after five minutes.' : '');
    } catch (err) {
      if (ended) return;
      if (!id && err instanceof Denied) return clearAccess(closed);
      if (!connected() || (!id && version !== revision)) return;
      if (id) {
        feedbackUntil = Date.now()+10000;
        status.textContent = 'Could not confirm this action. Check before retrying.';
        if (!clip) setTimeout(() => sync(), 250);
        return;
      }
      feedbackUntil = 0;
      grid.replaceChildren();
      inbox.replaceChildren();
      latest = layout = undefined;
      status.textContent = 'Disconnected. Reconnecting…';
    } finally {
      if (clip) {
        clipping = false;
        layout = undefined;
        for (const b of grid.querySelectorAll('button[data-clip]')) b.disabled = false;
      } else if (id) busy = false;
      else polling = false;
    }
  }
  form.onsubmit = async e => {
    e.preventDefault();
    if (audience || ended || token || resuming) return;
    form.querySelector('button').disabled = true;
    try {
      accept(await call('pair', {code:code.value,remember:remember.checked}));
      code.value = '';
      // Confirm the browser accepted the cookie before showing it as trusted.
      try { await renew(); }
      catch (err) {
        if (err instanceof Denied) temporary = true;
        else renewAt = 0;
      }
      await sync();
    } catch (err) { status.textContent = err.message; }
    finally { form.querySelector('button').disabled = false; }
  };
  if (!/^[a-f0-9]{48}$/.test(invite)) {
    form.hidden = true;
    status.textContent = 'Open the full invite link, including the part after #.';
    return;
  }
  if (audience) {
    title.textContent = 'Public deck';
    form.hidden = true;
    sync();
  } else {
    try { localStorage.removeItem(key); } catch {}
    try { sessionStorage.removeItem(key); } catch {}
    resume();
  }
  function reconnect() {
    if (connected()) return sync();
    if (!audience && form.hidden && !ended) return resume();
  }
  window.addEventListener('online',reconnect);
  document.addEventListener('visibilitychange',()=>{if (!document.hidden) reconnect();});
  setInterval(() => { if (connected() && expired()) clearAccess(closed); else if (!document.hidden) reconnect(); }, 6000);
})();
