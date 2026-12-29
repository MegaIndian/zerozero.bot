// OBS Browser Source. No client input, microphone, settings or general event stream.
let audio, lastBuzz, previous;
function buzz() {
  audio ??= new AudioContext();
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  oscillator.type = 'sawtooth';
  oscillator.frequency.value = 130;
  gain.gain.value = 0.12;
  gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.55);
  oscillator.connect(gain).connect(audio.destination);
  oscillator.start();
  oscillator.stop(audio.currentTime + 0.6);
}
async function refresh() {
  let data = {};
  try {
    const response = await fetch('/api/voice/viewer', { cache: 'no-store', signal: AbortSignal.timeout(2000) });
    if (response.ok) data = await response.json();
  } catch { /* clear stale text on disconnect */ }
  const words = data.words || [];
  if (previous !== JSON.stringify(words)) {
    previous = JSON.stringify(words);
    document.querySelector('main').replaceChildren(...words.map(textContent => Object.assign(document.createElement('span'), { textContent })));
  }
  document.querySelector('#hit').textContent = data.violation ? 'Violation · ' + data.violation : '';
  document.querySelector('#banner').textContent = data.banner || '';
  if (data.buzz && lastBuzz !== data.buzz) {
    lastBuzz = data.buzz;
    try { buzz(); } catch { /* text still works without audio support */ }
  }
  setTimeout(refresh, 350);
}
refresh();
