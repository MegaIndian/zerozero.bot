// Profile menu, like OBS's: pick the profile in use, or make a new one, duplicate,
// rename or remove one, and switch this profile's features on or off. Switching swaps the
// app's channels, commands, timed messages and settings in place, then every open page
// (including OBS docks and overlays) reloads into the new profile.
(() => {
  const $ = (id) => document.getElementById(id);
  const overlayMode = new URLSearchParams(location.search).has('overlay');
  const mainDesk = !['overlay', 'popout', 'chat'].some(key => new URLSearchParams(location.search).has(key));
  const button = $('pf-button');
  const menu = $('pf-menu');
  let state = null;
  let removeArmed = null;
  // Set while this page switches profiles itself, so the server's "profile changed" event
  // doesn't reload the page halfway through (that can cut off Remove's second request).
  let leaving = false;

  function el(tag, props = {}, ...kids) {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids);
    return n;
  }

  // Where each feature shows in the sidebar; hidden with a style rule so buttons that other
  // scripts add later are hidden too.
  const FEATURE_SELECTORS = {
    workspaces: '#open-workspaces',
    controls: '#open-controls',
    channelPoints: '#open-channel-points',
    predictions: '#open-predictions, #open-auto-predictions, #desk-predictions-card',
    commands: '#open-commands, #open-counters',
    counters: '#open-counters',
    people: '#open-people',
    chats: '#add-chat, #chats',
    viewerList: '#open-viewer-list',
    viewerGraph: '#open-graph',
    ai: '#open-ask',
    onstream: '#open-onstream',
    activity: '#open-activity,#popout-activity,#desk-activity-card,#open-moderation,#desk-popouts [data-window="activity"]',
    tts: '#open-tts',
    obs: '#open-obs, #desk-obs-card',
    voice: '#open-voice',
    autoPredictions: '#open-auto-predictions',
    popouts: '#popout-chat,#popout-activity,.go-setting,#open-popouts',
    bannedWords: '#open-banned',
    history: '#open-history',
  };

  function apply(s) {
    const sameFeatures = state && state.active === s.active && state.label === s.label &&
      state.newFeaturesOn === s.newFeaturesOn && JSON.stringify(state.features) === JSON.stringify(s.features);
    // The embedded editor stays loaded when its panel closes.
    const editor = $('overlays-frame');
    const overlayModes = profile => profile.features.filter(f => ['overlayPresets', 'rotatingWords'].includes(f.id) && f.on).map(f => f.id).join(',');
    if (editor?.getAttribute('src') && state && overlayModes(state) !== overlayModes(s)) {
      editor.contentWindow.location.reload();
    }
    state = s;
    window.setPluginsEnabled?.(s.features.some(f => f.id === 'plugins' && f.on));
    if ($('open-studio-tools')) $('open-studio-tools').hidden = !mainDesk || !s.features.some(f => f.id === 'studioTools' && f.on);
    window.chatToolsEnabled = s.features.some(f => f.id === 'chatTools' && f.on);
    window.chatProfile = s.active;
    const enabled = id => mainDesk && s.features.some(f => f.id === id && f.on);
    for (const [buttonId, feature] of [['automations', 'automations'], ['chat-creator', 'ai'], ['decks', 'decks'], ['rehearsal', 'rehearsal'], ['forbidden', 'forbidden']]) {
      const control = $('open-' + buttonId);
      if (control) control.hidden = !enabled(feature);
    }
    if (typeof window.dispatchEvent === 'function' && typeof CustomEvent !== 'undefined') {
      window.dispatchEvent(new CustomEvent('chat-tools', { detail: { enabled: window.chatToolsEnabled, profile: s.active } }));
      window.dispatchEvent(new CustomEvent('rehearsal-enabled', { detail: { enabled: enabled('rehearsal') } }));
    }
    if (!enabled('forbidden') && $('forbidden')?.open) $('forbidden').close();
    if (typeof chatPace !== "undefined") chatPace.setRate(!onStream && s.features.some(f => f.id === 'chatPace' && f.on) ? s.chatRate : 0);
    document.body.dataset.profile = s.isDefault ? 'stream' : 'other';
    const off = s.features.filter((f) => !f.on && FEATURE_SELECTORS[f.id]).map((f) => FEATURE_SELECTORS[f.id]);
    let style = $('zzb-feature-style');
    if (!style) document.head.append((style = el('style', { id: 'zzb-feature-style' })));
    style.textContent = off.length ? `${off.join(',')}{display:none!important}` : '';
    if (s.features.some((f) => f.id === 'popouts' && !f.on)) $('desk-popouts')?.close();
    $('pf-current').textContent = s.label;
    const badge = $('profile-badge');
    if (badge) {
      badge.textContent = s.label.toUpperCase();
      badge.hidden = overlayMode || s.isDefault;
    }
    const base = document.title.replace(/^\[[^\]]*\] /, '');
    document.title = s.isDefault ? base : `[${s.label}] ${base}`;
    if ($('pf-features-dlg').open) {
      const speed = $('pf-features').querySelector('select');
      if (sameFeatures && speed) speed.value = String(s.chatRate);
      else renderFeatures();
    }
  }

  async function call(path, body) {
    const r = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'That did not work.');
    return data;
  }

  // ---------- the menu ----------
  function item(text, onClick, opts = {}) {
    const b = el('button', { type: 'button', role: opts.radio ? 'menuitemradio' : 'menuitem', className: `pf-item ${opts.className ?? ''}` });
    if (opts.radio) b.setAttribute('aria-checked', String(Boolean(opts.checked)));
    b.append(el('span', { className: 'pf-check', textContent: opts.checked ? '✓' : '' }), el('span', { textContent: text }));
    if (opts.disabled) b.disabled = true;
    b.onclick = onClick;
    return b;
  }

  function renderMenu() {
    const s = state;
    const list = s.profiles.map((p) =>
      item(p.label, () => switchTo(p.id), { radio: true, checked: p.id === s.active }),
    );
    const canRemove = !s.isDefault;
    menu.replaceChildren(
      el('div', { className: 'pf-menu-list' }, ...list),
      el('hr'),
      item('New…', () => openName('new')),
      item('Duplicate…', () => openName('duplicate')),
      item('Rename…', () => openName('rename')),
      item(removeArmed === s.active ? `Click again to remove ${s.label}` : 'Remove', removeClick, {
        disabled: !canRemove,
        className: removeArmed === s.active ? 'pf-danger armed' : 'pf-danger',
      }),
      el('hr'),
      item('Features…', openFeatures),
    );
    if (!canRemove) menu.lastElementChild.previousElementSibling.previousElementSibling.title = "Stream can't be removed";
  }

  function openMenu() {
    renderMenu();
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    menu.querySelector('.pf-item')?.focus();
  }
  function closeMenu() {
    menu.hidden = true;
    removeArmed = null;
    button.setAttribute('aria-expanded', 'false');
  }
  button.onclick = () => (menu.hidden ? openMenu() : closeMenu());
  document.addEventListener('click', (e) => {
    // composedPath, not target.closest: Remove re-renders the menu while the click is still
    // on its way, so the clicked button is no longer in the page by the time it gets here.
    if (!menu.hidden && !e.composedPath().some((n) => n.classList?.contains('pf-switch'))) closeMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !menu.hidden) closeMenu();
  });

  async function switchTo(id) {
    closeMenu();
    if (id === state.active) return;
    $('pf-current').textContent = 'Switching…';
    try {
      await call('/api/profiles/switch', { id });
      // The server tells every open page to reload; this page does too, in case it missed it.
      location.reload();
    } catch (e) {
      $('pf-current').textContent = state.label;
      alertInline(e.message);
    }
  }

  async function removeClick() {
    // Remove asks twice, like OBS. It switches to Stream first, since the profile in use can't be removed.
    if (removeArmed !== state.active) {
      removeArmed = state.active;
      renderMenu();
      return;
    }
    const id = state.active;
    leaving = true;
    try {
      await call('/api/profiles/switch', { id: 'stream' });
      await call('/api/profiles/delete', { id });
      location.reload();
    } catch (e) {
      leaving = false;
      closeMenu();
      alertInline(e.message);
    }
  }

  function alertInline(msg) {
    let n = $('pf-alert');
    if (!n) {
      n = el('p', { id: 'pf-alert', className: 'error pf-alert' });
      button.parentElement.append(n);
    }
    n.textContent = msg;
    n.hidden = false;
    setTimeout(() => (n.hidden = true), 6000);
  }

  // ---------- new / duplicate / rename ----------
  const nameDlg = $('pf-name-dlg');
  const nameForm = $('pf-name-form');
  let nameMode = 'new';

  function openName(mode) {
    closeMenu();
    nameMode = mode;
    const titles = { new: 'New profile', duplicate: `Duplicate ${state.label}`, rename: `Rename ${state.label}` };
    const hints = {
      new: 'Starts empty: no channels, commands or timed messages. Sign-ins stay the same.',
      duplicate: `A copy of ${state.label}: channels, commands, timed messages, Ask AI settings and features.`,
      rename: '',
    };
    $('pf-name-title').textContent = titles[mode];
    $('pf-name-hint').textContent = hints[mode];
    $('pf-name-ok').textContent = mode === 'rename' ? 'Rename' : 'Create and switch';
    $('pf-new-features').hidden = mode === 'rename';
    nameForm.label.value = mode === 'rename' ? state.label : mode === 'duplicate' ? `${state.label} copy` : '';
    nameForm.newFeaturesOn.checked = mode === 'new' ? true : state.newFeaturesOn;
    $('pf-name-error').hidden = true;
    nameDlg.showModal();
    nameForm.label.select();
  }

  $('pf-name-cancel').onclick = () => nameDlg.close();
  nameForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const label = nameForm.label.value;
    try {
      if (nameMode === 'rename') {
        apply(await call('/api/profiles/update', { id: state.active, label }));
        nameDlg.close();
        return;
      }
      await call('/api/profiles/create', {
        label,
        newFeaturesOn: nameForm.newFeaturesOn.checked,
        copyFrom: nameMode === 'duplicate' ? state.active : undefined,
      });
      location.reload();
    } catch (err) {
      $('pf-name-error').textContent = err.message;
      $('pf-name-error').hidden = false;
    }
  });

  // ---------- features ----------
  const featDlg = $('pf-features-dlg');
  function renderFeatures() {
    $('pf-features-title').textContent = `Features in ${state.label}`;
    const row = (checked, text, onChange, isNew) => {
      const box = el('input', { type: 'checkbox', checked });
      box.onchange = async () => {
        try {
          apply(await onChange(box.checked));
          $('pf-features-error').hidden = true;
        } catch (e) {
          box.checked = !box.checked;
          $('pf-features-error').textContent = e.message;
          $('pf-features-error').hidden = false;
        }
      };
      const r = el('label', { className: 'pf-row toggle' }, box, el('span', { className: 'switch' }), el('span', { textContent: text }));
      if (isNew) r.append(el('span', { className: 'live-tag', textContent: 'NEW' }));
      return r;
    };
    const speed = el('select', {}, ...(state.chatRates || []).map(rate => el('option', { value: rate, textContent: String(rate), selected: rate === state.chatRate })));
    speed.onchange = async () => {
      try {
        apply(await call('/api/profiles/chat-rate', { rate: Number(speed.value) }));
        $('pf-features-error').hidden = true;
      } catch (err) {
        speed.value = String(state.chatRate);
        $('pf-features-error').textContent = err.message;
        $('pf-features-error').hidden = false;
      }
    };
    $('pf-features').replaceChildren(
      ...state.features.filter(f => f.id !== 'workspaces' || $('open-workspaces')).flatMap((f) => {
        const toggle = row(f.on, f.label, (on) => call('/api/profiles/feature', { profile: state.active, feature: f.id, on }), f.stage === 'new');
        if (f.id !== 'chatPace' || !f.on) return [toggle];
        return [toggle, el('label', { className: 'pf-row' }, 'Target messages per minute', speed),
          el('p', { className: 'hint', textContent: 'Quiet chat appears immediately. During bursts, chat speeds up as needed to stay within two seconds of live.' })];
      }),
      el('hr'),
      row(state.newFeaturesOn, 'Turn on new features as they arrive', (on) => call('/api/profiles/update', { id: state.active, newFeaturesOn: on })),
    );
    if (state.beta) $('pf-new-note').textContent = "You're on Beta, so NEW features are on in every profile unless you switch them off.";
  }
  function openFeatures() {
    closeMenu();
    renderFeatures();
    featDlg.showModal();
  }
  $('pf-features-close').onclick = () => featDlg.close();

  // ---------- start ----------
  fetch('/api/profiles').then((r) => r.json()).then(apply).catch(() => {});
  // Another window switched or changed profiles: follow it.
  window.addEventListener('zzb-event', (e) => {
    const ev = e.detail;
    if (ev.type !== 'profile' || leaving) return;
    if (state && ev.active !== state.active) location.reload();
    else apply(ev);
  });
})();
