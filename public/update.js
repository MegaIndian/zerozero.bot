// Update button at the bottom of the sidebar. Only the desktop app can update
// itself, so in a browser on a bot run from source (`npm start`) this stays
// hidden. In the app's window on such a bot, it updates the app (not the bot).
// Windows/Linux: the newest release downloads in the background; the
// button then says "Update to x.y.z" and restarts into it. Mac: it downloads the
// new .dmg to drag into Applications. While you're live it asks twice, because
// a restart drops chat and the OBS overlays for a few seconds (not when the bot
// was started outside the app: it keeps running, only the window restarts).
// Stable | Beta under it picks which releases the app gets. Beta asks first; going
// back to Stable offers the newest finished version, even if that's an older one.
(() => {
  const box = document.getElementById('update');
  const button = document.getElementById('update-button');
  const note = document.getElementById('update-note');
  if (!box || new URLSearchParams(location.search).has('overlay')) return;

  let status = null;
  let confirmUntil = 0;
  let confirmTimer = null;
  let channelError = '';
  let switching = false;
  const stable = document.getElementById('channel-stable');
  const beta = document.getElementById('channel-beta');
  const betaConfirm = document.getElementById('beta-confirm');

  // The app's own window can ask the app directly (desktop/preload.cjs). Used
  // when the bot was started outside the app: its server can't see the updater,
  // and the button should keep working if that bot stops.
  const bridge = window.zzbDesktopUpdate;
  const outside = bridge ? bridge.status().then((s) => s.outside, () => false) : Promise.resolve(false);

  // action: 'status', 'check', 'install' or 'channel' (with which one)
  async function ask(action, channel) {
    if (await outside) return { ...(await bridge[action](channel)), desktop: true };
    const res = await (action === 'status'
      ? fetch('/api/update')
      : fetch(`/api/update/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ channel }) }));
    const answer = await res.json();
    if (!res.ok) throw new Error(answer.error || 'That did not work.');
    return answer;
  }

  function render() {
    const s = status;
    if (!s || !s.desktop || s.state === 'unpackaged') return void (box.hidden = true);
    box.hidden = false;
    box.dataset.state = s.state;
    const confirming = Date.now() < confirmUntil;
    if (confirming) box.dataset.confirm = '1';
    else delete box.dataset.confirm;
    button.title = '';
    button.disabled = s.state === 'checking' || s.state === 'downloading';
    let label = 'Check for updates';
    // With a bot started outside the app, all of this is about the app alone.
    const version = `${s.outside ? 'App version' : 'Version'} ${s.current}`;
    const updateTo = `${s.older ? 'Go back' : 'Update'} ${s.outside ? 'the app ' : ''}to ${s.version}`;
    let hint = version;
    switch (s.state) {
      case 'checking':
        label = 'Checking for updates…';
        break;
      case 'downloading':
        label = `Downloading ${s.version}… ${s.percent ?? 0}%`;
        hint = 'You can keep streaming; nothing restarts until you say so.';
        break;
      case 'ready':
        label = confirming ? "You're live: click again to restart" : updateTo;
        hint = confirming
          ? 'Chat and OBS overlays drop for a few seconds while it restarts.'
          : 'Restarts zerozero.bot (about 10 seconds). Or it installs next time you quit.';
        break;
      case 'available':
        label = updateTo;
        hint = s.platform === 'linux'
          ? 'Downloads the AppImage. Verify it, make it executable and open it.'
          : `Downloads ${s.older ? 'that' : 'the new'} version. Drag it into Applications.`;
        break;
      case 'none':
        hint = `${version}, the newest${s.channel === 'beta' ? ' beta or release' : ''}.`;
        break;
      case 'error':
        hint = `${version}. Couldn't check just now.`;
        button.title = s.detail || '';
        break;
    }
    if (s.outside) {
      if (s.state === 'ready') hint = 'Restarts the app window (about 10 seconds).';
      hint = hint.replace(/\.?$/, '.') + ' The bot was started outside the app, so it keeps running. Update it with git pull, then start it again.';
    }
    button.textContent = label;
    note.textContent = channelError || hint;
    stable.setAttribute('aria-pressed', String(s.channel !== 'beta'));
    beta.setAttribute('aria-pressed', String(s.channel === 'beta'));
    stable.disabled = beta.disabled = switching;
  }

  async function refresh() {
    try {
      status = await ask('status');
    } catch {
      return;
    }
    render();
  }

  button.addEventListener('click', async () => {
    if (!status) return;
    channelError = '';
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
      ask('install').catch(() => {});
      return;
    }
    if (status.state === 'available') {
      status = await ask('install').catch(() => status);
      return render();
    }
    status = { ...status, state: 'checking' };
    render();
    status = await ask('check').catch(() => status);
    render();
  });

  async function pick(channel) {
    betaConfirm.close();
    channelError = '';
    confirmUntil = 0;
    switching = true;
    render();
    try {
      status = await ask('channel', channel);
    } catch (err) {
      channelError = `Couldn't switch: ${err.message}`;
    }
    switching = false;
    render();
  }
  stable.addEventListener('click', () => {
    if (status?.channel === 'beta') pick('stable');
  });
  beta.addEventListener('click', async () => {
    if (!status || status.channel === 'beta') return;
    // A bot started outside the app keeps its own features; the app's own bot gets them.
    document.getElementById('beta-when').textContent = status.outside ? 'When the app runs the bot itself' : 'From the next restart';
    const names = await fetch('/api/profiles').then((r) => r.json())
      .then((p) => p.features.filter((f) => f.stage === 'new').map((f) => f.label), () => []);
    document.getElementById('beta-list').textContent = names.length ? ` (now: ${names.join(', ')})` : '';
    if (!betaConfirm.open) betaConfirm.showModal();
  });
  document.getElementById('beta-yes').addEventListener('click', () => pick('beta'));
  document.getElementById('beta-no').addEventListener('click', () => betaConfirm.close());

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
