(()=>{
  const params=new URLSearchParams(location.search);
  if (window.top!==window || ['overlay','chat','popout','game'].some(k=>params.has(k))) return;
  const by=id=>document.getElementById('tw-'+id), dlg=by('access');
  const names={rewards:'Manage Channel Points rewards',modes:'Change chat settings',review:'Review AutoMod messages',
    whispers:'Read incoming whispers',clips:'Create public clips',chatters:'Read connected accounts for Viewer list'};
  let epoch=0, state, waiting=false, busy=false;
  const note=text=>by('note').textContent=text;
  const post=async(path,body={})=>{
    const res=await fetch('/api/twitch/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store'});
    const data=await res.json();
    if(!res.ok || (path!=='access' && data.error)) throw Error(data.error||'Could not check Twitch. Reopen permissions.');
    return data;
  };
  const selected=()=>Array.from(by('choices').querySelectorAll('input:checked:not(:disabled)'),i=>i.value);
  function update(){
    const enough=state.account && state.base && !selected().length;
    by('start').hidden=!!enough;
    by('reconnect').hidden=!enough;
    by('disconnect').hidden=!state.account;
    if(state.account&&state.base)note(enough?'Connected. No further approval needed for the selected features.':'Review your selection before approving on Twitch.');
    by('start').textContent=state.account?'Approve additional access':'Connect Twitch';
  }
  function clear(){
    epoch++; waiting=false; busy=false; state=null;
    by('code').textContent=''; by('account').textContent=''; by('choices').replaceChildren();
    by('pending').hidden=by('options').hidden=true; note('');
  }
  async function load(requested=[]){
    clear();
    const id=epoch;
    note('Checking Twitch…');
    try {
      const data=await post('access');
      if(id!==epoch||!dlg.open)return;
      state=data;
      const wrong=data.account && data.channel && data.account.toLowerCase()!==data.channel.toLowerCase();
      by('account').textContent=(data.account?'Signed in as '+data.account:'Signed out')+
        (data.channel?' · Channel #'+data.channel:'')+(wrong?' · Only the channel owner can manage rewards.':'');
      if(data.status==='pending'){
        waiting=true; by('pending').hidden=false;
        for(const k of ['copy','copy-open','link'])by(k).hidden=true;
        note('Sign-in already started. Use the original code or cancel to start again.');return;
      }
      for(const k of data.allowed){
        const row=document.createElement('label'), box=document.createElement('input');
        box.type='checkbox'; box.value=k; box.disabled=data.granted.includes(k);
        box.checked=box.disabled||requested.includes(k); box.onchange=update;
        row.append(box,names[k]+(box.disabled?' · Granted':'')); by('choices').append(row);
      }
      const retained=data.granted.filter(k=>!data.allowed.includes(k));
      by('retained').textContent=retained.length?'Also retained: '+retained.map(k=>names[k]).join(', '):'';
      by('options').hidden=false; update();
      note(data.error || (data.account && !data.base?'Some standard Twitch permissions are missing.':
        data.account && !selected().length?'Connected. No further approval needed for the selected features.':''));
    }catch(e){if(id===epoch)note(e.message)}
  }
  window.openTwitchAccess=(requested=[])=>{
    if(document.body.classList.contains('ct-private')||dlg.open)return;
    dlg.showModal(); load(requested);
  };
  async function start(reconnect){
    if(!state||busy||waiting)return;
    const id=epoch; busy=true;
    const {account,profile,channel}=state, choices=selected();
    by('options').hidden=true; note('Requesting a code…');
    try {
      const result=await post('authorize',{account,profile,channel,choices,reconnect});
      if(id!==epoch||!dlg.open)return;
      if(result.status!=='pending'){await load();return}
      waiting=true; by('pending').hidden=false;
      by('code').textContent=result.userCode||'';
      for(const k of ['copy','copy-open','link'])by(k).hidden=!result.userCode;
      note('Waiting for approval on Twitch.');
    }catch(e){if(id===epoch){by('options').hidden=false;note(e.message)}}
    finally{if(id===epoch)busy=false}
  }
  function copy(open){
    const code=by('code').textContent,id=epoch;
    if(!code||!waiting)return;
    const fallback=()=>{if(id===epoch)note('Copy unavailable. Select the code above and copy it manually, then open twitch.tv/activate.')};
    try{
      navigator.clipboard.writeText(code).then(()=>{if(id===epoch)note('Code copied. If Twitch did not open, use the activation link.')},fallback);
    }catch{fallback();return}
    if(open)by('link').click();
  }
  by('copy').onclick=()=>copy(false);by('copy-open').onclick=()=>copy(true);
  by('start').onclick=()=>start(false);by('reconnect').onclick=()=>start(true);
  by('disconnect').onclick=async()=>{
    if(!state?.account||busy||waiting||!dlg.open)return;
    const {account,profile}=state, id=epoch;
    if(!window.confirm('Disconnect Twitch account '+account+'? Twitch features in all profiles will need a new sign-in. The separate bot stays connected.'))return;
    if(id!==epoch||!dlg.open)return;
    busy=true;
    by('options').hidden=true;
    note('Disconnecting Twitch...');
    try{
      await post('logout',{account,profile});
      if(id===epoch)await load();
    }catch(e){
      if(id===epoch){busy=false;by('options').hidden=false;note(e.message)}
    }
  };
  by('cancel').onclick=async()=>{const id=epoch;try{await post('cancel');if(id===epoch)load()}catch(e){if(id===epoch)note(e.message)}};
  by('close').onclick=()=>dlg.close();
  dlg.onclose=()=>{if(!dlg.open){clear();if(document.getElementById('channel-points').open)document.getElementById('cp-refresh').click()}};
  const conceal=()=>{if(dlg.open){clear();dlg.close()}};
  for(const event of ['chat-concealed','zzb-disconnected','pagehide'])window.addEventListener(event,conceal);
  window.addEventListener('zzb-event',({detail:e})=>{
    if(!dlg.open)return;
    if(e.type==='profile'&&state&&e.active!==state.profile)conceal();
    if(e.type==='auth'&&e.status!=='pending')load();
  });
})();
