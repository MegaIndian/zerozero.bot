// On stream window: the OBS address, a live preview, "describe what you want" (Ask AI builds
// it), and the text boxes and alerts with Test / Show-Hide / Delete. Self-contained.
(() => {
  if (new URLSearchParams(location.search).has('overlay')) return;
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = '/onstream.css';
  document.head.append(css);

  const el = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids);
    return n;
  };
  const post = async (path, body = {}) => {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong.');
    return data;
  };

  const nav = document.querySelector('nav.nav');
  const openBtn = nav
    ? el('button', { id: 'open-onstream', type: 'button', className: 'nav-item' }, el('span', { className: 'ico', textContent: '▣' }), 'On stream')
    : el('button', { id: 'open-onstream', type: 'button', textContent: 'On stream' });
  openBtn.querySelector('.ico')?.setAttribute('aria-hidden', 'true');
  if (nav) nav.append(openBtn);
  else document.querySelector('#bar .actions, .actions')?.prepend(openBtn);

  const stageUrl = `${location.origin}/stage.html`;
  const dlg = el('dialog', { id: 'onstream', className: 'wide' });
  dlg.innerHTML = `
    <div class="dlg-head"><h2>On stream</h2><button type="button" data-close aria-label="Close">✕</button></div>
    <p class="hint">Text boxes and alerts all show in one OBS Browser Source (1920 × 1080):</p>
    <div class="url-row"><code data-url></code><button type="button" data-copy>Copy</button></div>
    <div class="preview"><iframe title="Preview of what shows on stream" data-preview></iframe></div>
    <form class="describe">
      <input name="q" maxlength="500" autocomplete="off" placeholder="Show my viewer count top right / a big alert for 500+ bits">
      <button class="primary">Build it</button>
    </form>
    <div class="answer" hidden></div>
    <h3>Text boxes</h3>
    <div data-texts></div>
    <h3>Alerts</h3>
    <div data-controls></div>
    <div data-alerts></div>
    <p class="hint">Alerts play for subs, resubs, gifted subs, bits and raids on Twitch, and Super Chats and new members on YouTube. Changes from Ask AI can be undone in Ask AI → What the AI built.</p>`;
  document.body.append(dlg);
  const $ = (s) => dlg.querySelector(s);
  $('[data-url]').textContent = stageUrl;
  $('[data-copy]').onclick = async () => {
    try { await navigator.clipboard.writeText(stageUrl); $('[data-copy]').textContent = 'Copied'; } catch { /* select it instead */ }
    setTimeout(() => ($('[data-copy]').textContent = 'Copy'), 1500);
  };

  // Click twice to delete, so a slip doesn't remove anything.
  function deleteButton(onDelete) {
    const b = el('button', { type: 'button', textContent: 'Delete' });
    let armed;
    b.onclick = async () => {
      if (!armed) {
        b.textContent = 'Sure?';
        armed = setTimeout(() => { b.textContent = 'Delete'; armed = undefined; }, 3000);
        return;
      }
      clearTimeout(armed);
      b.disabled = true;
      await onDelete().catch((err) => { b.disabled = false; b.textContent = err.message; });
    };
    return b;
  }

  function render({ textBoxes, alerts, profile, paused }) {
    const status = el('span', { role:'status', textContent:paused ? 'Alerts paused' : '' });
    const controls = $('[data-controls]');
    controls.replaceChildren(...['Pause','Resume','Clear'].map(label => {
      const button = el('button', { type:'button', textContent:label+' alerts' });
      button.onclick = async () => {
        controls.inert = true;
        try {
          const state = await post('/api/studio/alerts',{profile,operation:label.toLowerCase()});
          status.textContent = state.paused ? 'Alerts paused' : label === 'Clear' ? 'Alerts cleared' : 'Alerts on';
        } catch (err) { status.textContent = err.message; }
        finally { controls.inert = false; }
      };
      return button;
    }),status);
    const texts = $('[data-texts]');
    texts.replaceChildren(
      ...(textBoxes.length
        ? textBoxes.map((t) => {
            const toggle = el('button', { type: 'button', textContent: t.enabled ? 'Hide' : 'Show' });
            toggle.onclick = () => post('/api/onstream/text/save', { ...t, enabled: !t.enabled }).catch(() => {});
            return el(
              'div',
              { className: `item${t.enabled ? '' : ' off'}` },
              el('span', { className: 'what' }, el('b', { textContent: t.name }), el('small', { textContent: ` ${t.text} · ${t.position}` })),
              toggle,
              deleteButton(() => post('/api/onstream/text/delete', { id: t.id })),
            );
          })
        : [el('p', { className: 'hint', textContent: 'None yet. Try "show my viewer count top right".' })]),
    );
    const list = $('[data-alerts]');
    list.replaceChildren(
      ...(alerts.length
        ? alerts.map((a) => {
            const test = el('button', { type: 'button', textContent: 'Test' });
            test.onclick = () => post('/api/onstream/alert/test', { id: a.id }).catch(() => {});
            const toggle = el('button', { type: 'button', textContent: a.enabled ? 'Turn off' : 'Turn on' });
            toggle.onclick = () => post('/api/onstream/alert/save', { ...a, enabled: !a.enabled }).catch(() => {});
            return el(
              'div',
              { className: `item${a.enabled ? '' : ' off'}` },
              el('span', { className: 'what' }, el('b', { textContent: `${a.emoji} ${a.name}` }), el('small', { textContent: ` ${a.event}${a.minAmount ? ` ${a.minAmount}+` : ''} · "${a.message}" · ${a.sound}` })),
              test,
              toggle,
              deleteButton(() => post('/api/onstream/alert/delete', { id: a.id })),
            );
          })
        : [el('p', { className: 'hint', textContent: 'None yet. Try "an alert for every new sub with a chime".' })]),
    );
  }

  // Lists stay current while the window is open (changes from Ask AI included).
  let events;
  const listen = () => {
    events = new EventSource('/onstream-events');
    events.onmessage = (e) => {
      try {
        const ev = JSON.parse(e.data);
        if (ev.type === 'setup') render(ev);
        if (ev.type === 'alert-status') $('[data-controls] span').textContent = ev.paused ? 'Alerts paused' : 'Alerts on';
      } catch { /* ignore */ }
    };
  };

  const form = $('.describe');
  const answer = $('.answer');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = form.q.value.trim();
    if (!q) return;
    answer.hidden = false;
    answer.className = 'answer thinking';
    answer.textContent = 'Building…';
    form.querySelector('button').disabled = true;
    try {
      const r = await post('/api/ai/ask', { question: q });
      answer.className = 'answer';
      answer.textContent = r.answer;
      form.q.value = '';
    } catch (err) {
      answer.className = 'answer error';
      answer.textContent = /API key/i.test(err.message) ? `${err.message} (Ask AI → Anthropic API key)` : err.message;
    } finally {
      form.querySelector('button').disabled = false;
    }
  });

  // Scale the 1920x1080 page to the preview box.
  const frame = $('[data-preview]');
  new ResizeObserver(([entry]) => {
    frame.style.transform = `scale(${entry.contentRect.width / 1920})`;
  }).observe($('.preview'));

  $('[data-close]').onclick = () => dlg.close();
  dlg.addEventListener('close', () => {
    events?.close();
    $('[data-preview]').src = 'about:blank';
  });
  openBtn.onclick = () => {
    listen();
    $('[data-preview]').src = '/stage.html';
    dlg.showModal();
  };
})();
