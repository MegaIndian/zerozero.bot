import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { posix } from 'node:path';

// Exec is a desktop-entry field with its own escaping and field codes.
export function autostartEntry(executable) {
  if (!posix.isAbsolute(executable) || /[\x00-\x1f\x7f%"'`$\\]/.test(executable))
    throw Error('Move the app to a folder without special characters and try again.');
  return '[Desktop Entry]\nType=Application\nName=zerozero.bot\nExec="' + executable + '" --hidden\n';
}

export function loginSettings(app, platform = process.platform, env = process.env, executable = process.execPath) {
  if (platform === 'linux') {
    const base = posix.isAbsolute(env.XDG_CONFIG_HOME || '') ? env.XDG_CONFIG_HOME : posix.join(app.getPath('home'), '.config');
    const dir = posix.join(base, 'autostart');
    const path = posix.join(dir, 'bot.zerozero.desktop');
    function enabled() {
      try { return readFileSync(path, 'utf8') === autostartEntry(env.APPIMAGE || executable); }
      catch { return false; }
    }
    return {
      enabled, hidden: false,
      set(on) {
        if (on === enabled()) return;
        if (!on) return unlinkSync(path);
        const entry = autostartEntry(env.APPIMAGE || executable);
        mkdirSync(dir, { recursive: true });
        writeFileSync(path, entry, { mode: 0o600, flag: 'wx' });
      },
    };
  }
  const options = platform === 'win32' ? { args: ['--hidden'] } : {};
  const settings = () => app.getLoginItemSettings(options);
  return {
    enabled: () => settings().openAtLogin,
    get hidden() {
      if (platform !== 'darwin') return false;
      const item = settings();
      return item.wasOpenedAtLogin || item.wasOpenedAsHidden;
    },
    set: openAtLogin => app.setLoginItemSettings({ ...options, openAtLogin }),
  };
}

// Keep the Electron permission preflight and the final request in sync.
export function installPermissions(session, base, main) {
  function ours(raw) {
    try { return new URL(raw).origin === base; } catch { return false; }
  }
  function allow(contents, permission, origin, details, request) {
    if (!ours(origin)) return false;
    for (const url of [details.requestingUrl, details.securityOrigin, details.embeddingOrigin]) {
      if (url && !ours(url)) return false;
    }
    // Chromium may check notification permission without a WebContents.
    if (!contents) return !request && permission === 'notifications';
    if (contents.isDestroyed() || !ours(contents.getURL())) return false;
    // The same-origin Overlays iframe also has a Copy button.
    if (permission === 'clipboard-sanitized-write') return true;
    if (contents !== main() || details.isMainFrame === false) return false;
    const page = new URL(contents.getURL());
    if (!['/', '/index.html'].includes(page.pathname) ||
        ['overlay','popout','chat'].some(key => page.searchParams.has(key))) return false;
    if (permission === 'notifications') return true;
    if (permission !== 'media') return false;
    return request
      ? details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'audio'
      : details.mediaType === 'audio';
  }
  session.setPermissionCheckHandler((contents, permission, origin, details = {}) =>
    allow(contents, permission, origin, details, false));
  session.setPermissionRequestHandler((contents, permission, callback, details = {}) =>
    callback(allow(contents, permission, details.requestingUrl, details, true)));
}

export function externalLinks({ prompt, launch, releases }) {
  let asking = false;
  const releaseRoot = releases.slice(0, releases.lastIndexOf('/') + 1);
  return async (raw, updater = false) => {
    let url;
    try { url = new URL(raw); } catch { return false; }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
    const trusted = url.href === 'https://www.twitch.tv/activate' ||
      (updater && url.href.startsWith(releaseRoot));
    try {
      if (!trusted) {
        if (asking) return false;
        asking = true;
        // Show the canonical origin separately. Query strings and fragments can contain private data.
        try {
          if (!await prompt({
            type: 'question', title: 'Open external link?',
            message: 'Open ' + url.origin + ' in your browser?',
            detail: (url.protocol === 'http:' ? 'This connection is not encrypted.\n' : '') +
              'Path: ' + url.pathname.slice(0, 200) + (url.pathname.length > 200 ? '…' : '') +
              (url.search || url.hash ? '\nAdditional link parameters are hidden.' : ''),
            buttons: ['Cancel', 'Open in browser'], defaultId: 0, cancelId: 0, noLink: true,
          })) return false;
        } finally { asking = false; }
      }
      await launch(url.href);
      return true;
    } catch { return false; }
  };
}
