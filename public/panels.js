// Side panels: every big window (class "wide") opens docked to the right of chat
// instead of as a popup. Chat stays visible. Clicking another menu item swaps the
// panel, clicking the open one again (or Chat, or Esc) closes it. The last panel
// is reopened when the app starts. Channels and Overlays dock too; only the
// small profile forms stay popups.
(() => {
  const params = new URLSearchParams(location.search);
  // ?chat= is a window with only a chat in it, ?popout= one with a single panel.
  if (['overlay', 'chat', 'popout'].some((p) => params.has(p))) return;

  const KEY = 'zzb.panel';
  const store = {
    get() { try { return localStorage.getItem(KEY); } catch { return null; } },
    set(v) { try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch {} },
  };

  const shell = document.getElementById('shell');
  const sidebar = document.getElementById('sidebar');
  if (!shell || !sidebar) return;
  const dock = document.createElement('aside');
  dock.id = 'dock';
  dock.hidden = true;
  shell.append(dock);

  let current = null;      // the docked dialog that is open
  let lastNav = null;      // { btn, at } menu item clicked just before a window opened
  const isPanel = (d) => d.classList.contains('wide');
  const navFor = (d) => d && d.dataset.nav ? document.getElementById(d.dataset.nav) : null;

  function closeCurrent() {
    const d = current;
    if (!d) return;
    // Use the window's own close button first so it stops its timers.
    const btn = d.querySelector('[data-close], .dlg-head button[aria-label="Close"]');
    if (btn) btn.click();
    if (d.open) d.close();
  }

  const nativeShowModal = HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.showModal = function () {
    if (!isPanel(this)) return nativeShowModal.call(this);
    if (current === this && this.open) return;
    if (current && current !== this) {
      navFor(current)?.classList.remove('panel-open');
      closeCurrent();
    }
    if (lastNav && Date.now() - lastNav.at < 2000 && lastNav.btn.id) this.dataset.nav = lastNav.btn.id;
    lastNav = null;
    if (this.parentElement !== dock) {
      dock.append(this);
      // The close event comes a moment later, maybe after the next panel opened.
      this.addEventListener('close', () => {
        if (current !== this) return;
        current = null;
        navFor(this)?.classList.remove('panel-open');
        dock.hidden = true;
        store.set(null);
      });
    }
    current = this;
    dock.hidden = false;
    this.show();
    const nav = navFor(this);
    nav?.classList.add('panel-open');
    if (nav?.id) store.set(nav.id);
  };

  // Menu clicks: same item again closes; Chat closes; anything else is remembered
  // so the panel it opens can light up its menu item.
  sidebar.addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-item');
    if (!btn || btn.tagName === 'A') return;
    // Commands and Counters share an editor. Switch tabs in place so an
    // unfinished form survives moving between the two sidebar shortcuts.
    const editor = current?.id === 'commands' && ['open-commands', 'open-counters'].includes(btn.id);
    const activity = current?.id === 'activity' && ['open-activity', 'open-moderation'].includes(btn.id);
    if (editor || activity) {
      const alternate = current.querySelector(editor ? '[data-tab="counters"].active' : '[data-group="mod"].active');
      if (Boolean(alternate) !== ['open-counters', 'open-moderation'].includes(btn.id)) {
        navFor(current)?.classList.remove('panel-open');
        current.dataset.nav = btn.id;
        btn.classList.add('panel-open');
        store.set(btn.id);
        return;
      }
    }
    if (current && navFor(current) === btn) {
      e.stopPropagation();
      e.preventDefault();
      closeCurrent();
      return;
    }
    if (!btn.id) { closeCurrent(); return; } // the Chat item
    lastNav = { btn, at: Date.now() };
  }, true);

  // A docked window is not a popup: clicking its empty space must not close it.
  dock.addEventListener('click', (e) => {
    if (e.target.tagName === 'DIALOG') e.stopPropagation();
  }, true);

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !current) return;
    if (document.querySelector('dialog:modal')) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    closeCurrent();
  });

  // Overlays: the Overlays page shown inside a panel instead of replacing the app.
  const ovBtn = document.getElementById('open-overlays');
  const ovDlg = document.getElementById('overlays-dlg');
  const ovFrame = document.getElementById('overlays-frame');
  if (ovBtn && ovDlg && ovFrame) {
    ovBtn.addEventListener('click', () => {
      if (!ovFrame.getAttribute('src')) ovFrame.src = '/overlays.html?embed=1';
      ovDlg.showModal();
    });
    ovDlg.querySelector('[data-close]')?.addEventListener('click', () => ovDlg.close());
  }

  // Reopen the last panel once its menu item exists (some are added after start).
  const want = store.get();
  if (want) {
    const started = Date.now();
    const tryOpen = () => {
      const btn = document.getElementById(want);
      if (btn && !btn.hidden) { btn.click(); return; }
      if (Date.now() - started < 5000) setTimeout(tryOpen, 150);
    };
    window.addEventListener('load', () => setTimeout(tryOpen, 0));
  }
})();
