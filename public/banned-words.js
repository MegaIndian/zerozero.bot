// Banned words window: the backup word filter for the overlay, alerts and bot replies.
// Points streamers at Twitch's AutoMod and Blocked Terms first, since those stop a message
// for everyone in chat; this list only keeps it off what this app puts on stream.
// Builds its own sidebar button and window, so the page layout only needs this script.
(() => {
  if (new URLSearchParams(location.search).has('overlay')) return;
  const $ = (id) => document.getElementById(id);

  const anchor = $('open-commands') || $('open-predictions');
  const openBtn = document.createElement('button');
  openBtn.type = 'button';
  openBtn.id = 'open-banned';
  openBtn.className = anchor?.className.replace(/\bactive\b/, '').trim() ?? '';
  if (anchor?.querySelector('.ico')) {
    const ico = document.createElement('span');
    ico.className = 'ico';
    ico.setAttribute('aria-hidden', 'true');
    ico.textContent = '⊘';
    openBtn.append(ico);
  }
  openBtn.append('Banned words');
  if (anchor) anchor.after(openBtn);
  else document.body.prepend(openBtn);

  const dlg = document.createElement('dialog');
  dlg.id = 'banned';
  dlg.className = 'wide';
  dlg.setAttribute('aria-labelledby', 'bw-title');
  dlg.innerHTML = `
    <div class="dlg-head">
      <h2 id="bw-title">Banned words</h2>
      <button type="button" id="bw-close" aria-label="Close">✕</button>
    </div>

    <details class="bw-first" id="bw-first">
      <summary>Use Twitch's own filters first <span class="bw-step-tag">recommended</span></summary>
      <p>Twitch and YouTube can stop a message for <b>everyone in your chat</b>, before this app or your overlay ever sees it. This list can't do that; it is the backup.</p>
      <ol>
        <li><b>Twitch AutoMod:</b> holds risky messages for you or your mods to approve. Turn it on and pick a level.</li>
        <li><b>Twitch Blocked Terms:</b> put your words here first. A message with one never shows in your Twitch chat.</li>
        <li><b>YouTube:</b> YouTube Studio → Settings → Community → <b>Blocked words</b>, and tick "Block links".</li>
      </ol>
      <div class="row wrap">
        <a class="btn" id="bw-twitch-link" target="_blank" rel="noopener">Open Twitch moderation settings</a>
        <a class="btn" href="https://studio.youtube.com/" target="_blank" rel="noopener">Open YouTube Studio</a>
      </div>
      <label class="inline bw-done"><input type="checkbox" id="bw-done"> Done, Twitch's filters are set up (folds this away)</label>
    </details>

    <form id="bw-form">
      <label class="inline"><input type="checkbox" name="enabled"> Use this backup list</label>
      <p class="hint">Catches what gets past Twitch and YouTube, on what this app puts on stream: the chat overlay, alerts ({message} and names), and bot replies (commands, !ask and timed messages never post a banned word).</p>

      <label>Words and phrases, one per line <span class="count" id="bw-count"></span>
        <textarea name="terms" rows="8" class="bw-terms" spellcheck="false" autocomplete="off" placeholder="badword&#10;two words&#10;dumb*"></textarea>
      </label>
      <p class="hint">Capitals, accents, repeated letters (baaad) and look-alikes (b4d, $, 0) are caught too. Whole words only, so "ass" leaves "class" alone; a * at either end also catches longer words ("dumb*" catches "dumbest"). Blurred until you click in, in case this window is ever on stream.</p>

      <label>When a message has one
        <select name="action">
          <option value="hide">Keep the whole message off the stream</option>
          <option value="mask">Show it with the word starred out (****)</option>
        </select>
      </label>
      <p class="hint">Paid messages (cheers, Super Chats, subs) are always starred, never hidden, so their alert still plays.</p>
      <label class="inline"><input type="checkbox" name="checkNames"> Also catch viewer names with a banned word (shown as "a viewer")</label>
      <label class="inline"><input type="checkbox" name="modsCanEdit"> Mods can add or remove words from chat: <code>!banword word</code>, <code>!unbanword word</code></label>
      <p class="hint">You can always use them. Those chat lines never show on stream, and the bot never repeats the word.</p>

      <div class="bw-try">
        <label>Try it <input id="bw-try" placeholder="Type a chat message to test the saved list" autocomplete="off"></label>
        <p id="bw-try-out" class="bw-try-out"></p>
      </div>

      <p class="error" id="bw-error" hidden></p>
      <div class="row">
        <span class="hint bw-saved" id="bw-saved"></span>
        <button type="button" id="bw-cancel">Close</button>
        <button class="primary">Save</button>
      </div>
    </form>`;
  document.body.append(dlg);

  const form = $('bw-form');
  const first = $('bw-first');
  const done = $('bw-done');
  let limits = { termsMax: 2000, termMax: 60 };

  const store = {
    get: () => { try { return localStorage.getItem('zzb-banned-first-done') === '1'; } catch { return false; } },
    set: (v) => { try { localStorage.setItem('zzb-banned-first-done', v ? '1' : '0'); } catch {} },
  };

  const lines = () => form.terms.value.split(/[\n,]+/).map((t) => t.trim()).filter(Boolean);
  const updateCount = () => {
    const n = lines().length;
    $('bw-count').textContent = `${n} / ${limits.termsMax}`;
  };
  form.terms.addEventListener('input', updateCount);

  function showError(text) {
    $('bw-error').hidden = !text;
    $('bw-error').textContent = text;
  }

  async function load() {
    const data = await fetch('/api/banned-words').then((r) => r.json());
    const s = data.settings;
    limits = data.limits;
    form.enabled.checked = s.enabled;
    form.terms.value = s.terms.join('\n');
    form.action.value = s.action;
    form.checkNames.checked = s.checkNames;
    form.modsCanEdit.checked = s.modsCanEdit;
    const ch = (data.twitchChannel || '').trim().toLowerCase().replace(/^.*twitch\.tv\//, '').replace(/[^a-z0-9_].*$/, '');
    $('bw-twitch-link').href = ch
      ? `https://dashboard.twitch.tv/u/${encodeURIComponent(ch)}/settings/moderation`
      : 'https://dashboard.twitch.tv/';
    updateCount();
  }

  async function post(path, body) {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong.');
    return data;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    try {
      const { settings } = await post('/api/banned-words/save', {
        enabled: form.enabled.checked,
        terms: lines(),
        action: form.action.value,
        checkNames: form.checkNames.checked,
        modsCanEdit: form.modsCanEdit.checked,
      });
      form.terms.value = settings.terms.join('\n');
      updateCount();
      $('bw-saved').textContent = `Saved, ${settings.terms.length} ${settings.terms.length === 1 ? 'word' : 'words'}.`;
      runTry();
    } catch (err) {
      showError(err.message);
    }
  });

  let tryTimer;
  async function runTry() {
    const text = $('bw-try').value;
    const out = $('bw-try-out');
    if (!text.trim()) { out.textContent = ''; out.dataset.state = ''; return; }
    const r = await post('/api/banned-words/try', { text }).catch(() => null);
    if (!r) return;
    out.dataset.state = r.hit ? 'hit' : 'ok';
    out.textContent = !r.hit
      ? 'Shown on stream as typed.'
      : r.action === 'mask'
        ? `Shown on stream as: ${r.shown}`
        : 'Kept off the stream (matched a banned word).';
  }
  $('bw-try').addEventListener('input', () => { clearTimeout(tryTimer); tryTimer = setTimeout(runTry, 250); });

  done.addEventListener('change', () => {
    store.set(done.checked);
    first.open = !done.checked;
  });

  $('bw-close').onclick = () => dlg.close();
  $('bw-cancel').onclick = () => dlg.close();

  openBtn.addEventListener('click', async () => {
    showError('');
    $('bw-saved').textContent = '';
    done.checked = store.get();
    first.open = !done.checked;
    dlg.showModal();
    await load().catch((err) => showError(err.message));
  });

  // A mod's !banword / !unbanword changes the list: reload it if the window is open.
  window.addEventListener('zzb-event', (e) => {
    if (e.detail?.type === 'banned-words' && dlg.open && document.activeElement !== form.terms) load().catch(() => {});
  });
})();
