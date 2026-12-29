// Electron checks new windows and navigation in the main process. The browser
// version also asks before following links outside this desk.
(() => {
  if (window.zzbDesktop) return;
  function check(event) {
    if (event.defaultPrevented || (event.type === 'auxclick' && event.button !== 1)) return;
    const link = event.target.closest?.('a[href]');
    if (!link) return;
    let url;
    try { url = new URL(link.href, location.href); } catch {}
    if (url?.protocol === 'blob:' && url.origin === location.origin && link.hasAttribute('download')) return;
    if (url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) {
      if (url.origin === location.origin || url.href === 'https://www.twitch.tv/activate') return;
      const warning = url.protocol === 'http:' ? 'This connection is not encrypted.\n' : '';
      if (window.confirm(warning+'Open '+url.origin+' in your browser?\n'+url.pathname.slice(0,200))) return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  document.addEventListener('click',check,true);
  document.addEventListener('auxclick',check,true);
})();
