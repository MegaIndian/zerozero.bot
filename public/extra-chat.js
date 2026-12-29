// Add optional read-only inputs before app.js binds the Channels form.
(() => {
  const form = document.getElementById('settings-form');
  if (!form) return;
  const hint = form.querySelector('.hint');
  function field(title, name, type) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = type;
    input.name = name;
    input.autocomplete = 'off';
    if (type === 'checkbox') {
      label.className = 'extra-chat-check';
      label.append(input, title);
    } else label.append(title, input);
    form.insertBefore(label, hint);
    return input;
  }
  field('Kick channel', 'kickChannel', 'text').placeholder = 'channel name or kick.com link';
  field('Read TikTok LIVE from TikFinity Desktop', 'tiktokChannel', 'checkbox');
  hint.textContent = 'Kick checks public chat about every 10 seconds. Enable Kick sending and moderation under Profile to connect your own channel. TikTok is read only through TikFinity Desktop. YouTube connects automatically when live.';

  const total = document.getElementById('viewers-total');
  for (const [key, name] of [['kick', 'Kick'], ['tiktok', 'TikTok']]) {
    const pill = document.createElement('span');
    pill.id = 'status-' + key;
    pill.className = 'pill ' + key;
    pill.dataset.state = 'off';
    const dot = document.createElement('i');
    dot.className = 'dot';
    const title = document.createElement('span');
    title.className = 'pname';
    title.textContent = name;
    const detail = document.createElement('small');
    detail.textContent = 'off';
    pill.append(dot, title, detail);
    total?.before(pill);
  }
})();
