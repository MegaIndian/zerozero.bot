const main = document.querySelector('main');
const params = new URLSearchParams(location.search);
const color = name => /^#[0-9a-f]{6}$/i.test(params.get(name)) ? params.get(name) : null;
const size = Math.max(10, Math.min(64, Number(params.get('size')) || 29));
document.body.style.fontSize = size + 'px';
document.body.style.color = color('text') || '#fff';
document.querySelector('header').style.fontSize = Math.round(size * 0.76) + 'px';
let previous;
async function refresh() {
  let running = false;
  try {
    const response = await fetch('/api/rotating-words', { cache: 'no-store', signal: AbortSignal.timeout(2000) });
    if (!response.ok) throw Error();
    const state = await response.json();
    running = state.running;
    const key = innerWidth + ':' + state.revision + ':' + state.hit;
    if (key !== previous) {
      main.style.setProperty('--accent', color('accent') || state.color);
      document.querySelector('header').textContent = state.title;
      document.querySelector('section').replaceChildren(...state.words.map(word => {
        const el = document.createElement('span');
        el.textContent = word;
        el.classList.toggle('hit', word === state.hit);
        el.style.fontSize = Math.min(size, Math.max(10, Math.floor((innerWidth - 85) / 5 / (word.length * 0.67)))) + 'px';
        return el;
      }));
      previous = key;
    }
    main.hidden = false;
  } catch {
    main.hidden = true;
  }
  if (parent !== window) parent.postMessage({ type: 'words-status', running }, location.origin);
  setTimeout(refresh, 400);
}
refresh();
