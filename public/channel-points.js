(() => {
  const $ = id => document.getElementById(id);
  const panel = $('channel-points');
  const message = $('cp-feedback');
  const create = $('cp-create');
  let context;
  function element(tag, text) {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }
  async function request(body) {
    const res = await fetch('/api/channel-points', body && {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...context, ...body }),
    });
    const data = await res.json();
    if (!res.ok || data.error) throw new Error(data.error || 'Could not reach Twitch. Refresh and try again.');
    return data;
  }
  function card(reward) {
    const { id, title, cost, rule, count, result } = reward;
    const details = document.createElement('details');
    const suffix = !reward.manageable ? 'Read only' : rule?.enabled ? 'Auto' : 'Fixed';
    details.append(element('summary', title + ' · ' + cost + ' points · ' + suffix));
    if (!reward.available) details.append(element('p', 'Paused or disabled on Twitch.'));
    if (!reward.manageable) {
      details.append(element('p', 'Check Twitch permissions or create a new reward here.'));
      return details;
    }
    if (count != null) details.append(element('p', 'This window: ' + count));
    if (result) details.append(element('p', result));
    const form = document.createElement('form');
    const toggle = element('label', ' Adjust cost automatically');
    const enabled = document.createElement('input');
    enabled.type = 'checkbox';
    enabled.checked = !!rule?.enabled;
    toggle.prepend(enabled);
    const fields = document.createElement('div');
    fields.className = 'cp-fields';
    for (const [key, name, initial] of [
      ['minutes', 'Window (minutes)', 15], ['high', 'Raise at or above', 5], ['up', 'Raise by', 50],
      ['low', 'Lower at or below', 0], ['down', 'Lower by', 25],
      ['min', 'Minimum cost', Math.max(1, Math.floor(cost / 2))], ['max', 'Maximum cost', Math.min(1000000000, cost * 2)],
    ]) {
      const label = element('label', name);
      const input = document.createElement('input');
      Object.assign(input, { type: 'number', required: true, name: key, min: key === 'low' ? 0 : 1,
        max: key === 'minutes' ? 1440 : 1000000000, value: rule?.[key] ?? initial });
      label.append(input);
      fields.append(label);
    }
    const status = element('p', '');
    status.setAttribute('role', 'status');
    form.append(toggle, fields, element('button', 'Save pricing'), status);
    form.onsubmit = e => {
      e.preventDefault();
      const rule = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, Number(v)]));
      rule.enabled = enabled.checked;
      run(async () => {
        await request({ action: 'save', id, rule });
        details.querySelector('summary').textContent = title + ' · ' + cost + ' points · ' + (rule.enabled ? 'Auto' : 'Fixed');
        status.textContent = rule.enabled ? 'Saved. Counting starts at the next live check.' : 'Saved. Automatic pricing is off.';
      }, status);
    };
    details.append(form);
    return details;
  }
  async function refresh() {
    const data = await request();
    const { profile, channel, owner, manage, rewards } = data;
    if (context?.channel !== channel || context?.profile !== profile || context?.owner !== owner) create.reset();
    context = { profile, channel, owner };
    $('cp-owner').textContent = channel ? '#' + channel : '';
    $('cp-state').textContent = data.status;
    $('cp-connect').hidden = manage;
    $('cp-new').hidden = !manage;
    $('cp-list').replaceChildren(...(rewards?.map(card) ?? []));
    if (!rewards?.length) $('cp-list').textContent = rewards ? 'No custom rewards yet.' : 'Refresh after checking your connection.';
  }
  async function run(action, out = message) {
    const buttons = panel.querySelectorAll('button:not([aria-label])');
    for (const button of buttons) button.disabled = true;
    out.textContent = 'Checking…';
    try {
      await action();
      if (out.textContent === 'Checking…') out.textContent = '';
    } catch (err) { out.textContent = err.message; }
    finally { for (const button of buttons) button.disabled = false; }
  }
  $('cp-refresh').onclick = () => run(refresh);
  $('cp-connect').onclick = () => window.openTwitchAccess?.(['rewards']);
  create.onsubmit = e => {
    e.preventDefault();
    const f = create.elements;
    run(async () => {
      await request({ action: 'create', title: f.namedItem('title').value, prompt: f.prompt.value,
        cost: f.cost.valueAsNumber, input: f.input.checked });
      create.reset();
      message.textContent = 'Reward created on Twitch.';
      try { await refresh(); } catch (err) { message.textContent += ' Refresh failed. ' + err.message; }
    });
  };
  panel.querySelector('[aria-label="Close"]').onclick = () => panel.close();
  $('open-channel-points').onclick = () => { panel.showModal(); run(refresh); };
})();
