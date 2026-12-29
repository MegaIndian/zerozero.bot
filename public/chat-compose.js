// Post only to the main, configured channel. Other chat tabs stay read-only.
(() => {
  const params = new URLSearchParams(location.search);
  if (['overlay', 'popout', 'chat'].some(k => params.has(k))) return;

  const chat = document.getElementById('chat');
  const tabs = document.getElementById('chats');
  const node = (tag, props = {}) => Object.assign(document.createElement(tag), props);
  const form = node('form', { id: 'chat-compose', hidden: true });
  const notice = node('div', { role: 'status', className: 'compose-notice' });
  const context = node('div', { className: 'compose-context', hidden: true });
  const cancel = node('button', { type: 'button', textContent: 'Cancel reply' });
  const select = node('select', { ariaLabel: 'Chat destination and sender' });
  const main = new Option('Twitch', 'main');
  const bot = new Option('Twitch bot', 'bot');
  const youtube = new Option('YouTube', 'youtube');
  const kick = new Option('Kick', 'kick');
  select.append(main, bot, youtube, kick);
  const input = node('input', {
    id: 'chat-input', type: 'text', autocomplete: 'off', ariaLabel: 'Chat message',
    placeholder: 'Message chat…', spellcheck: true,
  });
  const send = node('button', { type: 'submit', className: 'primary', textContent: 'Send' });
  const line = node('div', { className: 'compose-line' });
  const menu = node('div', { id: 'chat-suggestions', role: 'listbox', hidden: true });
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-controls', menu.id);
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  line.append(select, input, send);
  const prepared = node('div',{hidden:true,className:'compose-proposal'});
  const use = node('button',{type:'button',textContent:'Review in composer'});
  const discard = node('button',{type:'button',textContent:'Dismiss'});
  const suggested = node('span');
  prepared.append(suggested,use,discard);
  form.append(menu, context, notice, line, prepared);
  document.getElementById('desk-foot').before(form);

  let profile = window.chatProfile;
  let enabled = !!window.chatToolsEnabled;
  let busy = false;
  let replyTo;
  let draftDestination;
  // Keep sent messages in memory, scoped to the current sender and destination.
  let sent = [], cursor = 0, unsent = '', historyFor;
  function forgetHistory() {
    sent = [];
    cursor = 0;
    unsent = '';
    historyFor = undefined;
  }
  window.addEventListener('chat-concealed',forgetHistory);
  let twitch = '', botLogin = '', channel = '', video = '', ytLogin = '';
  const isMine = () => !document.body.classList.contains('ct-private') &&
    (tabs.hidden || !!tabs.querySelector('[data-key="mine"][aria-pressed=true]'));
  let kickAccount;
  const platform = () => ['youtube', 'kick'].includes(select.value) ? select.value : 'twitch';
  const sender = () => ({ main: twitch, bot: botLogin, youtube: ytLogin, kick: kickAccount?.account })[select.value];
  const destination = () => platform() === 'youtube' ? video : platform() === 'kick' ? kickAccount?.channel : channel;
  const identity = () => JSON.stringify([profile, select.value, sender(), destination(), platform() === 'kick' && kickAccount?.session]);
  const limit = () => platform() === 'youtube' ? 200 : 500;
  function clearProposal() { prepared.hidden = true; suggested.textContent = ''; }
  discard.onclick = clearProposal;
  use.onclick = () => {
    if (prepared.hidden || !enabled || busy || !isMine()) return;
    if (input.value || replyTo) { notice.textContent = 'Finish your current message or reply first.'; return; }
    input.value = suggested.textContent;
    draftDestination = identity();
    clearProposal();
    notice.textContent = 'Review the draft, sender and destination before sending.';
    refresh();
    input.focus();
  };
  window.addEventListener('chat-concealed',clearProposal);

  function refresh() {
    form.hidden = !enabled || !isMine();
    main.text = twitch ? 'Twitch · ' + twitch : 'Twitch';
    bot.text = botLogin ? 'Bot · ' + botLogin : 'Twitch bot';
    bot.hidden = !botLogin && select.value !== 'bot';
    youtube.text = ytLogin ? 'YouTube · ' + ytLogin : 'YouTube';
    kick.hidden = !kickAccount && select.value !== 'kick';
    kick.text = kickAccount ? 'Kick · ' + kickAccount.channel : 'Kick disconnected';
    select.title = select.selectedOptions[0].text + (destination() ? ' → ' + destination() : '');
    send.disabled = busy || !input.value.trim();
    select.disabled = input.disabled = cancel.disabled = busy;
    if (form.hidden) dismiss();
  }

  function endReply() {
    replyTo = undefined;
    context.hidden = true;
    context.replaceChildren();
  }
  cancel.onclick = () => { endReply(); input.focus(); };
  select.onchange = () => {
    forgetHistory();
    dismiss();
    if (platform() !== 'twitch') endReply();
    draftDestination = identity();
    notice.textContent = '';
    refresh();
    input.focus();
  };

  window.replyToChat = msg => {
    if (!enabled || busy || !isMine() || msg.otherChannel || !['twitch', 'youtube'].includes(msg.platform)) return;
    select.value = msg.platform === 'youtube' ? 'youtube' : select.value === 'bot' ? 'bot' : 'main';
    endReply();
    dismiss();
    notice.textContent = '';
    if (msg.platform === 'twitch') {
      replyTo = msg.id;
      context.replaceChildren(node('span', { textContent: 'Replying to ' + msg.user }), cancel);
      context.hidden = false;
    } else {
      input.value = '@' + msg.user.replace(/^@/, '') + ' ' + input.value;
    }
    draftDestination = identity();
    refresh();
    input.focus();
  };

  let options = [];
  let selected = 0;
  let range;
  function dismiss() {
    menu.hidden = true;
    menu.replaceChildren();
    options = [];
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }
  function choose(index) {
    input.setRangeText(options[index].value + ' ', range[0], range[1], 'end');
    dismiss();
    draftDestination ??= identity();
    refresh();
    input.focus();
  }
  function mark(index) {
    selected = (index + options.length) % options.length;
    for (const [i, item] of Array.from(menu.children).entries()) item.setAttribute('aria-selected', String(i === selected));
    const item = menu.children[selected];
    input.setAttribute('aria-activedescendant', item.id);
    item.scrollIntoView({ block: 'nearest' });
  }
  function suggest() {
    dismiss();
    const pos = input.selectionStart;
    if (pos !== input.selectionEnd) return;
    const token = input.value.slice(0, pos).match(/(?:^|\s)([@:][^\s]*)$/)?.[1];
    if (!token) return;
    const prefix = token.slice(1).toLowerCase();
    range = [pos - token.length, pos];
    if (token.startsWith('@')) {
      const seen = new Set();
      const rows = chat.querySelectorAll('.msg[data-user]:not([data-chat],.banned-row,.removed)');
      for (let i = rows.length - 1; i >= 0 && options.length < 6; i--) {
        const row = rows[i];
        if (row.dataset.platform !== platform() || row.hidden || !row.getClientRects().length) continue;
        const name = row.dataset.user.replace(/^@/, '');
        if (name.toLowerCase().startsWith(prefix) && !seen.has(name)) {
          options.push({ value: '@' + name });
          seen.add(name);
        }
      }
    } else if (platform() === 'twitch') {
      for (const [value, url] of window.chatEmotes || []) {
        if (value.toLowerCase().startsWith(prefix)) options.push({ value, url });
        if (options.length === 6) break;
      }
    }
    if (!options.length) return;
    for (const [i, { value, url }] of options.entries()) {
      const item = node('div', { role: 'option', id: 'chat-option-' + i });
      if (typeof url === 'string' && url.startsWith('https://'))
        item.append(node('img', { alt: '', referrerPolicy: 'no-referrer', src: url }));
      item.append(value);
      item.onmousedown = e => e.preventDefault();
      item.onclick = () => choose(i);
      menu.append(item);
    }
    menu.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    mark(0);
  }
  input.oninput = e => {
    cursor = sent.length;
    notice.textContent = input.value.length > limit() ? 'Message too long. Limit: ' + limit() + ' characters.' : '';
    if (!input.value && !replyTo) draftDestination = undefined;
    else draftDestination ??= identity();
    refresh();
    if (!e.isComposing) suggest();
  };
  window.addEventListener('chat-emotes-ready', () => {
    if (document.activeElement === input) suggest();
  });
  input.onblur = dismiss;
  input.onclick = suggest;
  input.onkeydown = e => {
    if (e.isComposing) return;
    if (!menu.hidden && ['ArrowDown', 'ArrowUp', 'Tab', 'Enter', 'Escape'].includes(e.key)) {
      e.preventDefault();
      if (e.key === 'Escape') dismiss();
      else if (e.key.startsWith('Arrow')) mark(selected + (e.key === 'ArrowDown' ? 1 : -1));
      else choose(selected);
    } else if (['ArrowUp','ArrowDown'].includes(e.key) && !replyTo && historyFor === identity() && sent.length &&
        !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      if (cursor === sent.length && e.key === 'ArrowDown') return;
      e.preventDefault();
      if (cursor === sent.length) unsent = input.value;
      cursor = Math.min(sent.length,Math.max(0,cursor + (e.key === 'ArrowUp' ? -1 : 1)));
      input.value = sent[cursor] ?? unsent;
      draftDestination = identity();
      refresh();
    } else if (e.key === 'Escape') endReply();
    else if (['Home', 'End', 'ArrowLeft', 'ArrowRight'].includes(e.key)) dismiss();
  };

  form.onsubmit = async e => {
    e.preventDefault();
    if (!enabled || busy || !isMine() || !input.value.trim()) return;
    dismiss();
    const message = input.value.trim();
    if (/^\/(?:mentions|layouts)$/i.test(message)) {
      input.value = '';
      endReply();
      draftDestination = undefined;
      refresh();
      document.getElementById(message.toLowerCase() === '/mentions' ? 'ct-inbox' : 'ct-layouts')?.click();
      return;
    }
    if (message.length > limit()) return void (notice.textContent = 'Shorten your message to ' + limit() + ' characters.');
    if (!sender()) return void (notice.textContent = platform() === 'kick' ? 'Connect Kick in the Kick desk.' :
      platform() === 'youtube' ? 'Connect YouTube in Stream first.' : 'Connect your Twitch account first.');
    if (!destination()) return void (notice.textContent = 'Wait for your chat to connect.');
    if (draftDestination !== identity()) {
      draftDestination = identity();
      endReply();
      notice.textContent = 'Chat changed. Review the destination and send again.';
      return;
    }
    busy = true;
    const postingAs = identity();
    refresh();
    notice.textContent = 'Sending…';
    try {
      const kickSend = platform() === 'kick';
      const res = await fetch(kickSend ? '/api/kick/tools' : '/api/chat/send', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile, platform: platform(), role: select.value, message, sender: sender(), destination: destination(), replyTo,
          ...(kickSend ? { action: 'send', session: kickAccount.session } : {}) }),
      });
      const result = await res.json();
      if (!res.ok || !result.sent) throw new Error(result.error || 'Check chat before retrying.');
      if (postingAs === identity() && enabled && isMine()) {
        if (historyFor !== postingAs) forgetHistory();
        historyFor = postingAs;
        if (sent.at(-1) !== message) sent.push(message);
        if (sent.length > 50) sent.shift();
        cursor = sent.length;
      }
      input.value = '';
      draftDestination = undefined;
      endReply();
      notice.textContent = '';
    } catch (error) {
      notice.textContent = error.message || 'Check chat before retrying.';
    } finally {
      busy = false;
      refresh();
      if (!form.hidden) input.focus();
    }
  };

  window.addEventListener('zzb-event', ({ detail: ev }) => {
    if (ev.type === 'chat-draft' && ev.profile === profile && enabled && isMine()) {
      suggested.textContent = ev.text;
      prepared.hidden = false;
      return;
    }
    if (ev.type === 'auth') twitch = ev.login || '';
    else if (ev.type === 'bot-auth') botLogin = ev.login || '';
    else if (ev.type === 'youtube-auth') ytLogin = ev.channel || '';
    else if (ev.type === 'status' && ev.platform === 'youtube') video = ev.state === 'connected' ? ev.detail.replace(/^video /, '') : '';
    else if (ev.type === 'status' && ev.platform === 'twitch') channel = ev.state === 'connected' ? ev.detail.replace(/^#/, '') : '';
    else return;
    if (!input.value && !replyTo && select.value === 'main' && !channel && video && ytLogin) select.value = 'youtube';
    refresh();
  });
  window.addEventListener('zzb-disconnected', () => { channel = video = ''; refresh(); });
  window.addEventListener('kick-account', ({detail}) => {
    kickAccount = detail?.connected ? detail : undefined;
    refresh();
  });
  window.addEventListener('chat-tools', ({ detail }) => {
    if (profile !== detail.profile || !detail.enabled) {
      forgetHistory();
      clearProposal();
      input.value = '';
      draftDestination = undefined;
      notice.textContent = '';
      endReply();
    }
    enabled = detail.enabled;
    profile = detail.profile;
    refresh();
  });
  new MutationObserver(refresh).observe(tabs, { childList: true, attributes: true, attributeFilter: ['hidden'] });
  new MutationObserver(refresh).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  refresh();
})();
