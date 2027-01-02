// Private main window. No chat text leaves the desk until the user chooses a provider.
(() => {
  const params = new URLSearchParams(location.search);
  if (['chat','popout','overlay'].some(k => params.has(k))) return;
  const get = id => document.getElementById(id);
  const launch = get('open-studio-tools');
  const chat = get('chat');
  const dialog = document.createElement('dialog');
  dialog.id = 'studio-tools';
  dialog.setAttribute('aria-labelledby','st-heading');
  dialog.innerHTML = '<div class="dlg-head"><h2 id="st-heading">Stream assistant</h2><button data-close>Close</button></div>' +
    '<nav aria-label="Stream assistant sections"></nav><p role="status"></p><section></section>';
  document.body.append(dialog);
  const nav = dialog.querySelector('nav'), body = dialog.querySelector('section'), status = dialog.querySelector('p');
  const node = (tag,text = '') => Object.assign(document.createElement(tag),{textContent:text});
  const btn = (label,fn) => {
    const b = node('button',label);
    b.onclick = async () => {
      b.disabled = true;
      try { await fn(); } catch(e) { status.textContent = e.message; }
      finally { b.disabled = false; }
    };
    return b;
  };
  let version = 0, profile, panel, count = 0, started = Date.now(), live = false;
  const dismissed = new WeakSet(), markers = [];
  const privateMode = () => document.body.classList.contains('ct-private');
  async function api(path,data) {
    const res = await fetch('/api/'+path, data ? {method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...data,profile})} : {cache:'no-store'});
    const result = await res.json();
    if (!res.ok || result.error) throw new Error(result.error || 'Unavailable.');
    if (result.profile && result.profile !== profile) throw new Error('Reopen the current profile.');
    return result;
  }
  function rows() {
    if (privateMode()) return [];
    const list = [];
    for (const row of chat.children) {
      const d = window.chatRowData?.get(row);
      if (!d || d.from || d.msg.otherChannel || d.ignored || d.msg.hidden || d.msg.banned ||
          row.classList.contains('ct-ignore') || row.classList.contains('removed')) continue;
      const text = (d.text || d.msg.parts.map(p => p.text ?? p.alt).join('')).trim();
      if (text) list.push({row,text,msg:d.msg});
    }
    return list;
  }
  function mark(label,time = Date.now()) {
    markers.unshift(new Date(time).toLocaleTimeString()+' · '+label);
    markers.length = Math.min(markers.length,100);
  }
  function jump(row) {
    if (!row.isConnected || row.classList.contains('removed')) throw new Error('Message no longer available.');
    dialog.close();
    chatNavigation();
    row.scrollIntoView({block:'center'});
  }
  function rundown() {
    const data = rows();
    const answered = new Set(data.map(d => d.msg.reply?.parent).filter(Boolean));
    const questions = data.filter(d => d.text.includes('?') && !dismissed.has(d.row) && !answered.has(d.msg.id));
    const clips = data.filter(d => d.msg.event || /\b(clip (it|that)|clipp?ed|wow|gg|insane)\b|[!?]{3}/i.test(d.text));
    const summary = count+' messages since opening this desk at '+new Date(started).toLocaleTimeString()+
      '. '+new Set(data.map(d=>d.msg.platform+':'+(d.msg.userId || d.msg.user))).size+' chatters in the current buffer.';
    const topic = questions.at(-1)?.text.slice(0,140) || 'What should we try next?';
    body.append(node('p',summary),btn('Refresh',()=>select('Briefing')),btn('Mark highlight',()=>{mark('Highlight');select('Briefing');}),
      btn('Save session report',()=>{
        const a = node('a');
        a.download = 'stream-report.txt';
        const report = [summary,'Questions without a visible reply',...questions.map(d => d.text),
          'Possible clip moments',...clips.map(d => new Date(d.msg.time).toLocaleTimeString()+' '+d.text),'Markers',...markers];
        a.href = URL.createObjectURL(new Blob([report.join('\n')],{type:'text/plain'}));
        a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),2000);
      }),node('h3','Conversation starter'),node('p',topic));
    for (const [label,items] of [['Questions without a visible reply',questions],['Possible clips from chat reactions',clips]]) {
      body.append(node('h3',label));
      if (!items.length) body.append(node('small','Nothing yet.'));
      for (const d of items.slice(-8).reverse()) {
        const line = node('div');
        line.append(btn(d.msg.user+' · '+d.text.slice(0,150),()=>jump(d.row)),
          btn(items === questions ? 'Answered' : 'Mark',()=>{
            if (items === questions) dismissed.add(d.row); else mark('Chat reaction',d.msg.time);
            select('Briefing');
          }));
        body.append(line);
      }
    }
    body.append(node('h3','Moderator signals and markers'),node('pre',markers.join('\n') || 'None this session.'));
  }
  async function insights(v) {
    const cfg = await api('chat-creator');
    if (v !== version) return;
    body.append(node('p','Choose where to send up to 60 recent message texts for questions, conversation ideas, possible clips and a wrap-up. Private notes stay here. Chat can contain personal details.'));
    const output = node('div');
    for (const [provider,label,ready] of [['model',cfg.model,cfg.ready],['codex','Codex',cfg.codex]]) {
      if (!ready) continue;
      body.append(btn('Analyze with '+label,async()=>{
        const selected = rows().slice(-60);
        if (!selected.length) throw new Error('Wait for chat messages first.');
        if (provider === 'codex' && !window.confirm('Send text from '+selected.length+' chat messages to Codex for analysis? Messages can contain personal information. This uses your ChatGPT plan.')) return;
        if (v !== version || privateMode() || !dialog.open) return;
        status.textContent = 'Analyzing recent chat…';
        const {items} = await api('chat-creator',{action:'assistant',configured:cfg.configured,provider,
          ...(provider === 'codex' ? {confirmText:true} : {}),
          lines:selected.map(d=>d.text.slice(0,320))});
        if (v !== version || privateMode()) return;
        output.replaceChildren();
        status.textContent = 'Based on '+selected.length+' messages. Select a source to view it.';
        const eligible = new Set(rows().map(d=>d.row));
        for (const item of items) {
          if (!item.sources.every(i=>eligible.has(selected[i-1]?.row))) continue;
          const line = node('p',item.text+' ');
          for (const i of item.sources) line.append(btn('#'+i,()=>jump(selected[i-1].row)));
          output.append(line);
        }
      }));
    }
    if (!cfg.ready && !cfg.codex) body.append(node('p','Connect a model in Ask AI or sign in with Codex.'));
    body.append(output);
  }
  const polling = new Map();
  window.stopStudioHealth = el => { clearTimeout(polling.get(el)?.timer); polling.delete(el); };
  window.startStudioHealth = el => {
    window.stopStudioHealth(el);
    const job = {};
    polling.set(el,job);
    let last;
    async function sample() {
      try {
        if (document.hidden) return;
        const [s,app] = await Promise.all([api('studio/health'),window.zzbDesktop?.metrics?.()]);
        if (polling.get(el) !== job) return;
        const delta = s.uptime - (last?.uptime || 0);
        const cpu = last && delta > 0 ? ((s.cpu.user+s.cpu.system-last.cpu.user-last.cpu.system)/10000/delta).toFixed(1)+'% of one core' : 'sampling';
        const lines = ['Server · '+Math.round(s.rss/1048576)+' MiB resident · '+cpu+' · '+s.clients+' connections'];
        if (app) {
          const total = app.reduce((n,p)=>n+p.memory,0);
          const gpu = app.find(p=>p.type === 'GPU');
          lines.push('Desktop · '+Math.round(total/1024)+' MiB working sets (includes shared pages) · '+app.reduce((n,p)=>n+p.cpu,0).toFixed(1)+'% CPU');
          if (gpu) lines.push('GPU process · '+Math.round(gpu.memory/1024)+' MiB system RAM');
        }
        const o = s.obs, prev = last?.obs;
        if (o) {
          lines.push('OBS · '+Number(o.fps).toFixed(1)+' FPS · '+Number(o.renderMs).toFixed(1)+' ms render · '+o.renderLag+' render skips · '+o.encodeLag+' encoder skips');
          if (o.streaming) {
            const bitrate = prev?.streaming && o.duration > prev.duration && o.bytes >= prev.bytes ?
              Math.round((o.bytes-prev.bytes)*8/(o.duration-prev.duration))+' kbps' : 'sampling bitrate';
            lines.push(bitrate+' · '+o.dropped+' dropped frames · '+Math.round(o.congestion*100)+'% congestion');
            if (o.dropped > prev?.dropped || o.congestion > .2) lines.push('Check your upload connection. OBS reports congestion or new dropped frames.');
          }
        } else lines.push('Connect OBS for encoder, frame and network stats.');
        last = s;
        el.textContent = lines.join('\n');
      } catch(err) { el.textContent = err.message; }
      finally { if (polling.get(el) === job) job.timer = setTimeout(sample,4000); }
    }
    sample();
  };
  function performanceView() {
    const monitor = node('pre','Reading performance…');
    body.append(monitor);
    window.startStudioHealth(monitor);
    if (window.zzbDesktop?.sampleGpu) {
      const gpu = node('p');
      body.append(btn('Sample GPU usage',async()=>{
        gpu.textContent = 'Reading Windows GPU counters…';
        const value = await window.zzbDesktop.sampleGpu();
        gpu.textContent = Number.isFinite(value) ? 'Busiest GPU engine for this app · '+value.toFixed(1)+'%' : 'GPU counters unavailable on this computer.';
      }),gpu);
    }
    const mode = node('select');
    mode.setAttribute('aria-label','Performance mode');
    for (const [key,title] of [['normal','Normal'],['lean','Low resource'],['game','Gaming']]) mode.add(new Option(title,key));
    mode.value = document.body.dataset.resourceMode || 'normal';
    mode.onchange = () => {
      document.body.dataset.resourceMode = mode.value;
      try { localStorage.setItem('zzb-power-'+profile,mode.value); } catch {}
      window.dispatchEvent(new Event('resource-mode'));
    };
    body.append(node('h3','Performance mode'),mode,node('p','Low resource skips avatars and third-party emotes. Gaming also hides badges, animations and decorative effects. Applies to this desk only.'));
    body.append(node('h3','Plugin rendering'),node('small','Measured time spent processing chat in this window. Plugins share one process.'));
    const costs = node('pre');
    const update = () => {
      const entries = window.pluginUsage?.() || [];
      costs.textContent = entries.map(p=>p.name+' · '+p.calls+' calls · '+p.total.toFixed(2)+' ms total · '+p.max.toFixed(2)+' ms peak'+(p.max>16?' · Slow frame':'')).join('\n') || 'No plugin activity.';
    };
    update();
    body.append(costs,btn('Refresh timings',update));
  }
  async function sounds(v) {
    const state = await api('studio/sounds');
    if (v !== version) return;
    body.append(node('p','Play effects through the OBS alerts source. Use only sounds you have permission to share.'),
      btn(state.paused ? 'Resume alerts' : 'Pause and clear alerts',async()=>{
        await api('studio/alerts',{operation:state.paused?'resume':'pause'}); select('Soundboard');
      }), btn('Clear current alerts',async()=>{await api('studio/alerts',{operation:'clear'});status.textContent='Alerts cleared.';}));
    for (const clip of [...['bell','pop','chime','success'].map(id=>({id,name:id})),...state.sounds]) {
      const line = node('div');
      line.append(btn('Play '+clip.name,async()=>{await api('studio/play',{sound:clip.id}); status.textContent='Sent to the alerts source.';}));
      if (clip.id.startsWith('clip-')) line.append(btn('Remove',async()=>{
        if (!confirm('Remove '+clip.name+' from this profile? Actions that use it will be silent.')) return;
        await api('studio/sounds',{action:'remove',id:clip.id}); select('Soundboard');
      }));
      body.append(line);
    }
    const file = node('input');
    file.type = 'file'; file.accept = '.mp3,.ogg,.wav'; file.setAttribute('aria-label','Audio file');
    body.append(file,btn('Add sound',async()=>{
      const clip = file.files[0];
      if (!clip || clip.size > 1048576) throw new Error('Choose an audio file up to 1 MiB.');
      const data = await new Promise((resolve,reject)=>{
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = () => reject(new Error('Cannot read file.'));
        reader.readAsDataURL(clip);
      });
      if (v !== version) return;
      await api('studio/sounds',{action:'upload',data,mime:clip.type,name:clip.name}); select('Soundboard');
    }));
  }
  const sections = { Briefing:rundown, 'AI insights':insights, Performance:performanceView, Soundboard:sounds };
  function cleanup() {
    version++;
    for (const el of polling.keys()) if (body.contains(el)) window.stopStudioHealth(el);
    body.replaceChildren();
    status.textContent = '';
  }
  async function select(name) {
    cleanup();
    panel = name;
    for (const b of nav.children) b.setAttribute('aria-pressed',String(b.textContent === name));
    const v = version;
    try { await sections[name](v); } catch(err) { if (v === version) status.textContent = err.message; }
  }
  for (const name of Object.keys(sections)) nav.append(btn(name,()=>select(name)));
  dialog.querySelector('[data-close]').onclick = () => dialog.close();
  dialog.onclose = cleanup;
  launch.onclick = () => {
    if (privateMode() || launch.hidden) return;
    profile = window.chatProfile;
    dialog.showModal(); select('Briefing');
  };
  function configure() {
    if (profile !== window.chatProfile) {
      markers.length = 0;
      count = 0;
      started = Date.now();
    }
    profile = window.chatProfile;
    let mode = 'normal';
    try { if (!launch.hidden) mode = localStorage.getItem('zzb-power-'+profile) || mode; } catch {}
    document.body.dataset.resourceMode = mode;
    window.dispatchEvent(new Event('resource-mode'));
    if (dialog.open) dialog.close();
  }
  window.addEventListener('chat-tools',configure);
  if (window.chatProfile) configure();
  window.addEventListener('chat-concealed',()=>{ if (dialog.open) dialog.close(); });
  window.addEventListener('chat-replay',()=>{live=false;});
  window.addEventListener('zzb-event',({detail:e})=>{
    if (e.type === 'chat-live') live=true;
    if (launch.hidden) return;
    if (e.type === 'chat' && live && !e.hidden && !e.banned && !e.otherChannel) count++;
    if (e.type === 'mod-signal') {
      mark('Moderator · '+e.text,e.time);
      if (dialog.open && panel === 'Briefing') select('Briefing');
      else if (!privateMode() && launch.lastChild?.nodeType === 3) launch.lastChild.data = 'Stream assistant •';
    }
    if (e.type === 'moderation' && dialog.open) select('Briefing');
  });
  launch.addEventListener('click',()=>{if (launch.lastChild?.nodeType === 3) launch.lastChild.data='Stream assistant';});
})();
