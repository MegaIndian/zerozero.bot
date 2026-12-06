// Update button at the bottom of the sidebar. Only the desktop app can update
// itself, so run from source (`npm start`) this stays hidden.
// Windows/Linux: the newest stable release downloads in the background; the
// button then says "Update to x.y.z" and restarts into it. Mac: it downloads the
// new .dmg to drag into Applications. While you're live it asks twice, because
// a restart drops chat and the OBS overlays for a few seconds.
(() => {
  const box = document.getElementById('update');
  const button = document.getElementById('update-button');
  const note = document.getElementById('update-note');
  if (!box || new URLSearchParams(location.search).has('overlay')) return;

  let status = null;
  let confirmUntil = 0;
  let confirmTimer = null;

  const post = (path) =>
    fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then((r) => r.json());

  function render() {
    const s = status;
    if (!s || !s.desktop || s.state === 'unpackaged') return void (box.hidden = true);
    box.hidden = false;
    box.dataset.state = s.state;
    const confirming = Date.now() < confirmUntil;
    if (confirming) box.dataset.confirm = '1';
    else delete box.dataset.confirm;
    button.disabled = s.state === 'checking' || s.state === 'downloading';
    let label = 'Check for updates';
    let hint = `Version ${s.current}`;
    switch (s.state) {
      case 'checking':
        label = 'Checking for updates…';
        break;
      case 'downloading':
        label = `Downloading ${s.version}… ${s.percent ?? 0}%`;
        hint = 'You can keep streaming; nothing restarts until you say so.';
        break;
      case 'ready':
        label = confirming ? "You're live: click again to restart" : `Update to ${s.version}`;
        hint = confirming
          ? 'Chat and OBS overlays drop for a few seconds while it restarts.'
          : 'Restarts zerozero.bot (about 10 seconds). Or it installs next time you quit.';
        break;
      case 'available':
        label = `Update to ${s.version}`;
        hint = 'Downloads the new version; drag it into Applications.';
        break;
      case 'none':
        hint = `Version ${s.current}, the newest.`;
        break;
      case 'error':
        hint = `Version ${s.current}. Couldn't check just now.`;
        button.title = s.detail || '';
        break;
    }
    button.textContent = label;
    note.textContent = hint;
  }

  async function refresh() {
    try {
      status = await fetch('/api/update').then((r) => r.json());
    } catch {
      return;
    }
    render();
  }

  button.addEventListener('click', async () => {
    if (!status) return;
    if (status.state === 'ready' && status.live && Date.now() >= confirmUntil) {
      confirmUntil = Date.now() + 4000;
      clearTimeout(confirmTimer);
      confirmTimer = setTimeout(render, 4100);
      return render();
    }
    confirmUntil = 0;
    if (status.state === 'ready') {
      button.disabled = true;
      button.textContent = 'Restarting…';
      note.textContent = 'zerozero.bot will open again in a few seconds.';
      post('/api/update/install').catch(() => {});
      return;
    }
    if (status.state === 'available') {
      status = await post('/api/update/install');
      return render();
    }
    status = { ...status, state: 'checking' };
    render();
    status = await post('/api/update/check').catch(() => status);
    render();
  });

  refresh();
  // A local request, so cheap: every 2 s while something is moving, every 10 s
  // otherwise (a background check can start a download at any time).
  let ticks = 0;
  setInterval(() => {
    ticks++;
    const moving = status && (status.state === 'downloading' || status.state === 'checking');
    if (moving || ticks % 5 === 0) refresh();
  }, 2000);
})();
