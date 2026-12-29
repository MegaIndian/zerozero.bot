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
