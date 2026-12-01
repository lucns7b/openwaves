"use strict";
const root = document.querySelector("#root");
const modal = document.querySelector("#dialog");
const listen = document.querySelector("#listen");
const audio = listen.querySelector("audio");
const versionPicker = document.querySelector("#listen-version");
const notice = document.querySelector("#notice");
const drawer = document.querySelector("#navigation");
const narrow = window.matchMedia("(max-width: 720px)");
narrow.addEventListener("change", () => { if (drawer.open) drawer.close(); });
drawer.addEventListener("click", event => {
  if (event.target === drawer && event.clientX >= drawer.getBoundingClientRect().right) drawer.close();
});
drawer.addEventListener("close", () => { drawer.replaceChildren(); });
const panels = ["Demos","Compartilhamentos","Destinatários","Histórico","Rastreamento","Configurações"];
const paths = [
  '<path d="M3 8v8m4-12v16m5-13v10m5-14v18m4-13v8"/>',
  '<path d="M9 15l6-6m-4-2 2-2a4 4 0 0 1 6 6l-3 3m-3 3-2 2a4 4 0 0 1-6-6l3-3"/>',
  '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2m1-15a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5"/>',
  '<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>',
  '<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6m-14-11h2l1-2 1 4 1-2h2"/>',
  '<path d="M3 7h5m4 0h9M3 17h9m4 0h5"/><circle cx="10" cy="7" r="2"/><circle cx="14" cy="17" r="2"/>'
];
let state, csrf = "", panel = 0, sub = "ativas", filter = "", report = null, selectedHistory = "", remoteHistory = null;
let noticeTimer;
const e = v => String(v ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const icon = n => '<svg aria-hidden="true" viewBox="0 0 24 24">'+paths[n]+'</svg>';
const brand = '<span class="brand"><i aria-hidden="true"><b></b><b></b><b></b><b></b></i>OpenWaves</span>';
const button = (action,label,id="",cls="subtle") => '<button type="button" class="'+cls+'" data-act="'+action+'" data-id="'+e(id)+'">'+e(label)+'</button>';
const textInput = (label,name,value="",extra="") => '<label>'+label+'<input name="'+name+'" value="'+e(value)+'" '+extra+'></label>';
const option = (value,label,selected=false) => '<option value="'+e(value)+'" '+(selected?"selected":"")+'>'+e(label)+'</option>';
const dropdowns = new WeakMap();
let dropdownCount = 0;
function syncSelect(select){
  const control=dropdowns.get(select);
  if(!control)return;
  control.value.textContent=select.selectedOptions[0]?.textContent||"Selecione";
  control.button.disabled=select.disabled||!select.options.length;
  control.list.replaceChildren(...Array.from(select.options,(item,index)=>{
    const choice=document.createElement("div");
    choice.setAttribute("role","option");
    choice.setAttribute("aria-selected",String(item.selected));
    if(item.disabled)choice.setAttribute("aria-disabled","true");
    choice.tabIndex=-1;
    choice.dataset.index=index;
    choice.textContent=item.textContent;
    return choice;
  }));
}
function enhanceSelects(scope){
  for(const select of scope.querySelectorAll("select")){
    if(dropdowns.has(select))continue;
    const name=select.getAttribute("aria-label")||select.labels[0]?.firstChild.textContent.trim()||"Selecionar";
    const wrapper=document.createElement("span");
    wrapper.className="dropdown";
    const trigger=document.createElement("button");
    trigger.type="button";
    trigger.className="dropdown-button";
    trigger.setAttribute("aria-label",name);
    trigger.setAttribute("aria-haspopup","listbox");
    const value=document.createElement("span");
    value.id="dropdown-value-"+(dropdownCount+1);
    trigger.append(value);
    trigger.setAttribute("aria-describedby",value.id);
    const list=document.createElement("span");
    list.className="dropdown-list";
    list.id="dropdown-"+ ++dropdownCount;
    list.setAttribute("role","listbox");
    list.setAttribute("aria-label",name);
    trigger.setAttribute("aria-controls",list.id);
    function close(returnFocus=false){
      list.hidden=true;
      trigger.setAttribute("aria-expanded","false");
      if(returnFocus)trigger.focus();
    }
    const enabled=()=>Array.from(list.querySelectorAll('[role=option]:not([aria-disabled=true])'));
    function open(last=false){
      list.hidden=false;
      trigger.setAttribute("aria-expanded","true");
      const choices=enabled();
      (choices.find(item=>item.getAttribute("aria-selected")==="true")||(last?choices.at(-1):choices[0]))?.focus();
    }
    function choose(item){
      if(!item||item.getAttribute("aria-disabled")==="true")return;
      select.selectedIndex=Number(item.dataset.index);
      close(true);
      syncSelect(select);
      select.dispatchEvent(new Event("change",{bubbles:true}));
    }
    close();
    select.after(wrapper);
    wrapper.append(trigger,list);
    select.hidden=true;
    dropdowns.set(select,{button:trigger,list,value});
    syncSelect(select);
    select.addEventListener("change",()=>syncSelect(select));
    trigger.addEventListener("click",()=>list.hidden?open():close());
    trigger.addEventListener("keydown",event=>{
      if(!["ArrowDown","ArrowUp"].includes(event.key))return;
      event.preventDefault();event.stopPropagation();open(event.key==="ArrowUp");
    });
    list.addEventListener("click",event=>choose(event.target.closest('[role=option]')));
    wrapper.addEventListener("focusout",event=>{if(!wrapper.contains(event.relatedTarget))close();});
    wrapper.addEventListener("keydown",event=>{
      if(list.hidden)return;
      const choices=enabled(), index=choices.indexOf(document.activeElement);
      const last=choices.length-1;
      switch(event.key){
        case "Escape": event.stopPropagation();close(true);break;
        case "Enter": case " ": choose(choices[index]);break;
        case "ArrowDown": choices[Math.min(last,index+1)]?.focus();break;
        case "ArrowUp": choices[Math.max(0,index-1)]?.focus();break;
        case "Home": choices[0]?.focus();break;
        case "End": choices[last]?.focus();break;
        case "Tab": close(true);return;
        default: return;
      }
      event.preventDefault();
    });
  }
}
const modeName = x => ({link:"Link individual",code:"Link e código",email:"Código por e-mail"}[x]||x);
const statusName = x => ({draft:"Rascunho",active:"Publicado",revoked:"Revogado"}[x]||x);
const dt = x => x ? new Date(typeof x==="number" && x<100000000000 ? x*1000 : x).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"}) : "Sem expiração";
const duration = n => Math.floor(n/60)+":"+String(Math.floor(n%60)).padStart(2,"0");
const fileInput = '<label>Arquivo de áudio<span class="file-picker"><span class="file-action" aria-hidden="true">Escolher arquivo</span><span class="file-name" aria-hidden="true">Nenhum arquivo selecionado</span><input type="file" name="file" accept=".wav,.flac,.mp3,.aif,.aiff,.ogg,.opus,.m4a,.aac" required></span></label><small>Mono ou estéreo · até 30 minutos e 512 MiB.</small>';
const formFooter = label => '<div class="error" role="alert"></div><div class="busy" role="status"></div><div class="actions"><button class="primary">'+label+'</button></div>';
const forms = (action,content,label,extra="") => '<form class="form" data-form="'+action+'" '+extra+'>'+content+formFooter(label)+'</form>';
const empty = (i,title,info) => '<div class="empty"><div class="filemark">'+icon(i)+'</div><h3>'+e(title)+'</h3><p>'+e(info)+'</p></div>';
const heading = (description,action="") => '<div class="heading"><div><h1>'+panels[panel]+'</h1><p class="subtitle">'+description+'</p></div>'+action+'</div>';
const row = (title,summary,actions="",i=null,titleAction=null) => '<div class="record"><div class="record-main">'+(i===null?"":'<span class="filemark">'+icon(i)+'</span>')+'<div><div class="name">'+(titleAction?button(titleAction[0],title,titleAction[1],"track-title"):e(title))+'</div><div class="sub">'+e(summary)+'</div></div></div><div class="actions">'+actions+'</div></div>';
const facts = pairs => '<dl class="facts">'+pairs.map(([k,v])=>'<dt>'+e(k)+'</dt><dd>'+e(v)+'</dd>').join("")+'</dl>';
const at = (list,id) => state[list].find(x=>x.id===id);
const versions = id => state.versions.filter(v=>v.demo_id===id);

async function api(path,data,headers={},file=null){
  const config = {method:data!==undefined||file?"POST":"GET",cache:"no-store",credentials:"same-origin",
    headers:{"X-Studio-CSRF":csrf,...headers}};
  if(file){config.body=file;config.headers["Content-Type"]="application/octet-stream";}
  else if(data!==undefined){config.body=JSON.stringify(data);config.headers["Content-Type"]="application/json";}
  const res = await fetch("/api/"+path,config);
  const value = await res.json();
  if(!res.ok){
    if(res.status===401 && path!=="login") {state=null;csrf="";if(modal.open)modal.close();login();}
    throw new Error(value.error || "Falha ao concluir a operação.");
  }
  return value;
}
function toast(message){
  notice.textContent=message;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>notice.textContent="",7000);
}
function dialog(title,content){
  modal.innerHTML='<div class="topline"><h2 id="dialog-title">'+e(title)+'</h2>'+button("close","×","","icon")+'</div>'+content;
  enhanceSelects(modal);
  modal.querySelector('[data-act="close"]').setAttribute("aria-label","Fechar");
  if(!modal.open)modal.showModal();
}
function login(){
  stopPreview();
  if(drawer.open)drawer.close();
  root.innerHTML='<main class="login"><div class="login-art">'+brand+'</div><section class="login-box"><div class="eyebrow">Estúdio local</div><h1>Entrar no estúdio</h1><p>Use a credencial de <code>admin-login.txt</code> na pasta privada do OpenWaves.</p>'+
    forms("login",textInput("Credencial do estúdio","password","","type=password required autocomplete=current-password autofocus"),"Entrar")+'</section></main>';
}
async function refresh(){
  state=await api("state");csrf=state.csrf;draw();
}
function navigation(mobile=false){
  function group(label, indexes){
    return '<div class="nav-group"><h2>'+label+'</h2>'+indexes.map(i=>
      '<button data-act="nav" data-id="'+i+'" '+(i===panel?'aria-current="page"':'')+'>'+icon(i)+'<span>'+panels[i]+'</span></button>'
    ).join("")+'</div>';
  }
  return '<div class="nav-head">'+brand+(mobile?button("hide-menu","Fechar"):"")+'</div>'+
    '<div class="workspace"><img src="/room.webp" alt=""><div><small>Estúdio local</small><strong>'+e(state.settings.brand)+'</strong></div></div>'+
    '<nav aria-label="Painel">'+group("Biblioteca",[0,1,2])+group("Administração",[3,4,5])+'</nav>'+
    '<div class="sidefoot">'+button("logout","Sair do estúdio")+'</div>';
}
function draw(){
  const content=[library,shares,recipients,history,forensics,settings][panel]();
  root.innerHTML='<div class="layout"><aside class="sidebar">'+navigation()+'</aside>'+
    '<main><header class="top"><button class="menu-trigger" data-act="show-menu" aria-controls="navigation" aria-haspopup="dialog"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 6h18M3 12h18M3 18h18"/></svg>Menu</button><span class="crumb">Estúdio <span aria-hidden="true">/</span> <b>'+panels[panel]+'</b></span></header><section class="page">'+content+'</section></main></div>';
  enhanceSelects(root);
}
function libraryRows(){
  if(sub==="playlists"){
    const list=state.playlists.filter(p=>p.title.toLocaleLowerCase().includes(filter.toLocaleLowerCase()));
    return list.map(p=>row(p.title,state.playlistItems.filter(i=>i.playlist_id===p.id).length+" demos",button("edit-playlist","Editar",p.id),0,["edit-playlist",p.id])).join("")||empty(0,"Nenhuma playlist","Agrupe demos para compartilhá-las na sequência escolhida.");
  }
  const list=state.demos.filter(d=>!!d.archived===(sub==="arquivadas") && d.title.toLocaleLowerCase().includes(filter.toLocaleLowerCase()));
  return list.map(d=>{
    const vs=versions(d.id),v=vs[0];
    if(!v)return row(d.title,"Nenhuma versão",button("import","Adicionar versão",d.id));
    return '<div class="record demo-row"><div class="record-main"><button class="play-demo" data-act="listen" data-id="'+e(v.id)+'" aria-label="Ouvir '+e(d.title)+'">▶</button><div>'+
      button("listen",d.title,v.id,"track-title")+'<div class="sub">'+e(v.label)+' · '+duration(v.duration)+'</div></div></div><div class="actions">'+
      (!d.archived?button("share-track","Compartilhar",v.id):"")+button("detail","Versões e detalhes",d.id)+'</div></div>';
  }).join("")||empty(0,filter?"Nenhum resultado":sub==="ativas"?"Sua biblioteca está vazia":"Nenhuma demo arquivada",filter?"Tente buscar por outro título.":sub==="ativas"?"Importe uma demo para criar sua primeira versão.":"As demos arquivadas aparecem aqui.");
}
function library(){
  const tabs=[["ativas","Ativas",state.demos.filter(d=>!d.archived).length],["arquivadas","Arquivadas",state.demos.filter(d=>d.archived).length],["playlists","Playlists",state.playlists.length]];
  return heading("Clique em uma faixa para ouvir ou compartilhe uma versão por convite.",sub==="playlists"?button("edit-playlist","+ Nova playlist","","primary"):button("import","+ Importar demo","","primary"))+
    '<div class="toolbar"><div class="tabs">'+tabs.map(([id,label,n])=>'<button data-act="sub" data-id="'+id+'" class="'+(id===sub?"active":"")+'">'+label+' <span class="count">'+n+'</span></button>').join("")+'</div><input id="search" type="search" aria-label="Buscar por título" placeholder="Buscar por título" value="'+e(filter)+'"></div><div id="library-rows">'+libraryRows()+'</div>';
}
function shares(){
  return heading("Acessos individuais e cópias marcadas por versão.",button("new-share","+ Criar compartilhamento","","primary"))+
    state.shares.map(s=>row(s.recipient,[modeName(s.mode),statusName(s.status),s.max_plays?s.max_plays+" reproduções":"Reproduções ilimitadas"].join(" · "),button("share-detail","Gerenciar",s.id),1,["share-detail",s.id])).join("")+
    (state.shares.length?"":empty(1,"Nenhum compartilhamento","Escolha um destinatário e as versões que ele poderá ouvir."));
}
function recipients(){
  return heading("Pessoas autorizadas a receber suas gravações.",button("new-recipient","+ Adicionar destinatário","","primary"))+
    (state.recipients.map(r=>row(r.name,r.email||"Identificação manual",'<span class="tag">'+state.shares.filter(s=>s.recipient_id===r.id).length+' compartilhamentos</span>',2)).join("")||empty(2,"Nenhum destinatário","Cadastre uma identificação manual ou um nome e e-mail."));
}
function remoteRows(events){
  const labels={session_opened:"Entrada na sala",play:"Reprodução iniciada",replay:"Nova reprodução"};
  return events.map(i=>row(labels[i.kind]||i.kind,dt(i.at)+(i.trackId?" · "+(at("versions",i.trackId)?.label||i.trackId):""))).join("")||'<p class="soft">Nenhum evento registrado.</p>';
}
function history(){
  return heading("Atividade administrativa local e eventos de acesso da distribuição.")+
    '<label>Origem<select id="history-share">'+option("","Estúdio local",!selectedHistory)+state.shares.filter(s=>s.status!=="draft").map(s=>option(s.id,s.recipient+" · "+dt(s.created),s.id===selectedHistory)).join("")+'</select></label><div class="audit">'+
    (selectedHistory?(remoteHistory?remoteRows(remoteHistory.events):'<p class="soft">Consultando distribuição…</p>')+
      (remoteHistory?.nextBefore?button("more-history","Eventos anteriores"):""):
      state.history.map(h=>row(h.action,dt(h.created)+(h.resource?" · "+h.resource:""))).join("")||empty(3,"Histórico vazio","As operações do estúdio aparecem aqui."))+'</div>';
}
function forensics(){
  let out=heading("Investigue uma gravação usando as chaves e os registros deste estúdio.")+forms("investigate",fileInput+'<label class="check"><input type="checkbox" name="speed"> Verificar alterações de velocidade</label>',"Analisar arquivo");
  if(!report)return out;
  const labels={match:"Correspondência válida",no_mark:"Nenhuma marca detectada",inconclusive:"Resultado inconclusivo"};
  out+='<section class="section report"><h2>'+labels[report.status]+'</h2>'+facts([["SHA-256",report.sha256],["Identificadores detectados",report.candidates.join(", ")||"Nenhum"]]);
  for(const m of report.matches){
    out+=facts([["Gravação",m.title+" · "+m.label],["Destinatário",m.recipient],["Compartilhamento",m.share_id],["Modalidade",modeName(m.mode)],["Criação",dt(m.created)]])+
      '<details><summary>Histórico de acesso</summary>'+(m.events?remoteRows(m.events):'<p class="soft">Distribuição indisponível.</p>')+'</details>';
  }
  return out+'<p class="soft">A correspondência identifica a cópia emitida. A autoria do vazamento exige outras evidências.</p><details><summary>Saída do detector</summary><pre>'+e(report.raw)+'</pre></details></section>';
}
function settings(){
  return heading("Identidade do estúdio, retenção de eventos locais e recuperação.")+
    forms("settings",textInput("Nome da banda no estúdio","brand",state.settings.brand,"required maxlength=80")+textInput("Retenção do histórico local (dias)","retention",state.settings.retention,"required type=number min=1 max=365"),"Salvar alterações")+
    '<div class="section tool"><h2>Distribuição</h2><p>Consulte o armazenamento e as operações contabilizadas pelo Worker.</p>'+button("usage","Consultar uso")+'<div id="usage"></div></div>'+
    '<div class="tool"><h2>Backup local</h2><p>Inclui biblioteca, originais, registros de marcação, chaves e credencial do estúdio. Guarde em um volume privado e criptografado.</p>'+button("backup","Criar backup")+'<div id="backup-result"></div></div>';
}
function stopPreview(){
  audio.pause();audio.removeAttribute("src");audio.load();listen.hidden=true;
  versionPicker.replaceChildren();
  syncSelect(versionPicker);
  updatePreview();
}
function preview(id,play=true){
  const v=at("versions",id);
  if(!v)return;
  const d=at("demos",v.demo_id);
  document.querySelector("#listen-title").textContent=d.title;
  versionPicker.innerHTML=versions(d.id).map(item=>option(item.id,item.label,item.id===id)).join("");
  syncSelect(versionPicker);
  listen.querySelector('[data-act="share-current"]').hidden=!!d.archived;
  listen.hidden=false;
  const src="/api/preview/"+encodeURIComponent(id);
  if(audio.getAttribute("src")!==src)audio.src=src;
  if(play)startPreview();
}
versionPicker.addEventListener("change",()=>preview(versionPicker.value));
function startPreview(){
  audio.play().catch(err=>{if(err.name!=="AbortError")toast("A prévia não iniciou. Tente novamente no player.");});
}
const playControl=listen.querySelector(".preview-play");
const seekControl=listen.querySelector("#preview-seek");
const muteControl=listen.querySelector("#preview-mute");
const volumeControl=listen.querySelector("#preview-volume");
function updatePreview(){
  const durationSeconds=Number.isFinite(audio.duration)?audio.duration:0;
  playControl.setAttribute("aria-label",audio.paused?"Reproduzir":"Pausar");
  playControl.classList.toggle("is-playing",!audio.paused);
  seekControl.disabled=!durationSeconds;
  seekControl.max=durationSeconds||1;
  seekControl.value=audio.currentTime;
  seekControl.setAttribute("aria-valuetext",duration(audio.currentTime));
  listen.querySelector("#preview-time").textContent=duration(audio.currentTime)+" / "+duration(durationSeconds);
  muteControl.textContent=audio.muted?"Mudo":"Som";
  muteControl.setAttribute("aria-pressed",String(audio.muted));
  muteControl.setAttribute("aria-label",audio.muted?"Ativar som":"Silenciar");
  volumeControl.value=audio.volume;
}
for(const event of ["play","pause","ended","emptied","durationchange","timeupdate","volumechange"]){
  audio.addEventListener(event,updatePreview);
}
playControl.addEventListener("click",()=>audio.paused?startPreview():audio.pause());
seekControl.addEventListener("input",()=>{audio.currentTime=Number(seekControl.value);});
muteControl.addEventListener("click",()=>{audio.muted=!audio.muted;});
volumeControl.addEventListener("input",()=>{audio.volume=Number(volumeControl.value);if(audio.volume)audio.muted=false;});
enhanceSelects(listen);
function demoDetail(id){
  const d=at("demos",id);
  dialog(d.title,'<p class="muted">'+e(d.description||"Sem descrição.")+'</p><div class="section"><h3>Versões</h3>'+
    versions(id).map(v=>'<div class="tool"><div class="topline"><strong>'+e(v.label)+' · '+duration(v.duration)+'</strong>'+button("listen","Ouvir versão",v.id)+'</div><details><summary>Informações do arquivo</summary>'+facts([["Importada em",dt(v.created)],["SHA-256",v.sha256],["ID da versão",v.id]])+'</details></div>').join("")+'</div><div class="actions">'+(!d.archived?button("import","Nova versão",id,"primary"):"")+button("archive",d.archived?"Restaurar":"Arquivar",id)+button("delete","Excluir",id,"danger")+'</div>');
}
function importForm(id){
  const d=at("demos",id);
  dialog(d?"Nova versão · "+d.title:"Importar demo",forms("import",fileInput+(d?'<input type="hidden" name="demo_id" value="'+e(id)+'">':textInput("Título","title","","required maxlength=180")+'<label>Descrição (opcional)<textarea name="description" maxlength="1500" rows="2"></textarea></label>')+
    textInput("Versão","label","v"+(d?versions(id).length+1:1),"required maxlength=80"),"Importar"));
}
function recipientForm(returnVersion=""){
  dialog("Adicionar destinatário",forms("recipient",'<input type="hidden" name="returnVersion" value="'+e(returnVersion)+'">'+textInput("Nome ou identificação","name","","required maxlength=180")+
    textInput("E-mail (opcional)","email","","type=email maxlength=254"),"Adicionar"));
}
function playlistForm(id){
  const p=at("playlists",id), selected=state.playlistItems.filter(i=>i.playlist_id===id).map(i=>i.demo_id);
  const ordered=[...selected,...state.demos.filter(d=>!selected.includes(d.id)).map(d=>d.id)].map(i=>at("demos",i)).filter(d=>d&&!d.archived);
  if(!ordered.length){dialog("Nova playlist","<p>Importe uma demo ativa para montar uma playlist.</p>");return;}
  const boxes=ordered.map(d=>'<div class="topline"><label class="check"><input name="items" type="checkbox" value="'+e(d.id)+'" '+(selected.includes(d.id)?"checked":"")+'>'+e(d.title)+'</label>'+button("move-up","Subir",d.id)+'</div>').join("");
  dialog(p?"Editar playlist":"Nova playlist",forms("playlist",'<input type="hidden" name="id" value="'+e(id)+'">'+textInput("Título","title",p?.title||"","required maxlength=180")+'<fieldset><legend>Demos em ordem de reprodução</legend><div class="choices">'+boxes+'</div></fieldset>',"Salvar playlist"));
}
function shareForm(version="",recipient=""){
  const demos=state.demos.filter(d=>!d.archived);
  if(!state.recipients.length||!demos.length){
    if(version&&!state.recipients.length){recipientForm(version);return;}
    dialog("Criar compartilhamento","<p>Escolha quem vai ouvir e qual faixa enviar.</p><div class='actions section'>"+(!state.recipients.length?button("new-recipient","Adicionar destinatário"):"")+(!demos.length?button("import","Importar demo"):"")+"</div>");return;
  }
  const boxes=demos.flatMap(d=>versions(d.id).map(v=>'<label class="check"><input type="checkbox" name="versions" value="'+e(v.id)+'" '+(v.id===version?'checked':'')+'>'+e(d.title+" · "+v.label)+'</label>')).join("");
  const lists=state.playlists.map(p=>'<label class="check"><input type="checkbox" name="playlists" value="'+e(p.id)+'">'+e(p.title)+'</label>').join("");
  dialog("Criar compartilhamento",forms("share",'<label>Destinatário<select name="recipient">'+state.recipients.map(r=>option(r.id,r.name+(r.email?" · "+r.email:""),r.id===recipient)).join("")+'</select></label>'+
    '<label>Modalidade<select name="mode">'+["link","code","email"].map(i=>option(i,modeName(i))).join("")+'</select></label><fieldset><legend>Versões</legend><div class="choices">'+boxes+'</div></fieldset>'+
    (lists?'<fieldset><legend>Playlists · versão ativa mais recente</legend><div class="choices">'+lists+'</div></fieldset>':'')+
    '<details class="access-options"><summary>Ajustar validade e limites</summary><div>'+textInput("Expiração (opcional, hora local)","expiresAt","","type=datetime-local")+'<div class="two">'+textInput("Reproduções (vazio = ilimitadas)","maxPlays","","type=number min=1 max=10000")+
    textInput("Sessões simultâneas","maxSessions","1","type=number min=1 max=10 required")+'</div>'+textInput("Duração máxima da sessão (minutos)","sessionMinutes","60","type=number min=1 max=1440 required")+
    '<label class="check"><input type="checkbox" name="allowSeek" checked> Permitir busca na faixa</label></div></details><small>Na próxima etapa, você confirma a publicação para gerar o link.</small>',"Continuar"));
}
function shareDetail(id){
  const s=at("shares",id);
  dialog(s.recipient,facts([["Estado",statusName(s.status)],["Modalidade",modeName(s.mode)],...(s.email?[["E-mail",s.email]]:[]),["Reproduções",s.max_plays||"Ilimitadas"],["Sessões simultâneas",s.max_sessions],["Duração da sessão",s.session_minutes+" min"],["Busca na faixa",s.allow_seek?"Permitida":"Desativada"],["Expiração",dt(s.expires_at)],["Criado em",dt(s.created)],["Identificador",s.id]])+
    (s.status==="draft"?forms("publish",'<input type="hidden" name="id" value="'+e(id)+'">'+(s.mode==="code"?textInput("Código a fornecer ao destinatário","code","","type=password required minlength=6 maxlength=64 autocomplete=off"):""),"Marcar, validar e publicar"):"")+
    '<div class="actions section">'+(s.status==="active"?button("link","Exibir link",id,"primary"):"")+(s.status!=="revoked"?button("confirm-revoke","Revogar",id,"danger"):"")+'</div>');
}
function showLink(result){
  dialog("Link individual",'<label>Envie este link ao destinatário<input id="share-url" readonly value="'+e(result.url)+'"></label><div class="actions section">'+button("copy","Copiar link","","primary")+'</div>');
}
async function loadHistory(older=false){
  const id=selectedHistory;
  if(!id)return;
  try{
    const value=await api("events",{id,before:older?remoteHistory.nextBefore:undefined});
    if(id===selectedHistory){remoteHistory=older?{...value,events:[...remoteHistory.events,...value.events]}:value;draw();}
  }catch(err){if(id===selectedHistory){remoteHistory={events:[]};draw();}toast(err.message);}
}
document.addEventListener("click",async event=>{
  const el=event.target.closest("[data-act]");if(!el)return;
  const act=el.dataset.act,id=el.dataset.id;
  try{
    if(act==="close")modal.close();
    else if(act==="show-menu"){drawer.innerHTML=navigation(true);drawer.showModal();drawer.querySelector('[aria-current="page"]').focus();}
    else if(act==="hide-menu"){drawer.close();}
    else if(act==="nav"){if(drawer.open)drawer.close();panel=Number(id);draw();const title=root.querySelector("h1");title.tabIndex=-1;title.focus();}
    else if(act==="sub"){sub=id;filter="";draw();}
    else if(act==="import")importForm(id);
    else if(act==="listen"){if(modal.open)modal.close();preview(id);}
    else if(act==="stop-preview")stopPreview();
    else if(act==="share-current")shareForm(versionPicker.value);
    else if(act==="share-track")shareForm(id);
    else if(act==="detail")demoDetail(id);
    else if(act==="new-recipient")recipientForm();
    else if(act==="edit-playlist")playlistForm(id);
    else if(act==="new-share")shareForm();
    else if(act==="share-detail")shareDetail(id);
    else if(act==="more-history")await loadHistory(true);
    else if(act==="move-up"){const row=el.parentElement;if(row.previousElementSibling)row.parentElement.insertBefore(row,row.previousElementSibling);}
    else if(act==="link")showLink(await api("link",{id}));
    else if(act==="copy"){const input=document.querySelector("#share-url");input.select();await navigator.clipboard.writeText(input.value);toast("Link copiado.");}
    else if(act==="logout"){await api("logout",{});state=null;report=null;csrf="";remoteHistory=null;selectedHistory="";login();}
    else if(act==="archive"){await api("demo",{id,action:"archive"});modal.close();await refresh();}
    else if(act==="delete" || act==="confirm-revoke"){
      const deletion=act==="delete";
      dialog(deletion?"Excluir demo?":"Revogar acesso?",'<p>'+ (deletion?"As versões desta demo e suas cópias na biblioteca local serão excluídas.":"O acesso será encerrado na distribuição. A revogação é permanente.")+'</p><div class="actions section">'+button(deletion?"do-delete":"do-revoke",deletion?"Excluir demo":"Revogar acesso",id,"danger")+button("close","Cancelar")+'</div>');
    }else if(act==="do-delete" || act==="do-revoke"){await api(act==="do-delete"?"demo":"revoke",{id,action:"delete"});if(act==="do-delete"&&at("versions",versionPicker.value)?.demo_id===id)stopPreview();modal.close();await refresh();}
    else if(act==="usage"){const u=await api("usage");document.querySelector("#usage").innerHTML=facts([["Armazenamento",(u.storedBytes/1048576).toFixed(1)+" / "+(u.storageLimit/1048576).toFixed(1)+" MiB"],["Operações",u.operations+" / "+u.operationLimit],["Mês",u.month]]);}
    else if(act==="backup"){el.disabled=true;const r=await api("backup",{});document.querySelector("#backup-result").innerHTML=facts([["Backup criado",r.file]]);}
  }catch(err){
    if(modal.open){let msg=modal.querySelector(".error");if(!msg){msg=document.createElement("p");msg.className="error";modal.append(msg);}msg.textContent=err.message;}else toast(err.message);
  }finally{el.disabled=false;}
});
document.addEventListener("input",event=>{if(event.target.id==="search"){filter=event.target.value;document.querySelector("#library-rows").innerHTML=libraryRows();}});
document.addEventListener("change",event=>{
  const input=event.target;
  if(input.type==="file"){
    input.closest(".file-picker").querySelector(".file-name").textContent=input.files[0]?.name||"Nenhum arquivo selecionado";
  }
  if(input.name!=="file"||input.form?.dataset.form!=="import"||!input.files.length)return;
  const title=input.form.elements.namedItem("title");
  if(title&&!title.value.trim())title.value=input.files[0].name.replace(/\.[^.]+$/,"").slice(0,180);
});
document.addEventListener("change",event=>{if(event.target.id==="history-share"){selectedHistory=event.target.value;remoteHistory=null;draw();loadHistory();}});
document.addEventListener("submit",async event=>{
  const f=event.target.closest("form[data-form]");if(!f)return;event.preventDefault();
  const operation=f.dataset.form,raw=new FormData(f),data=Object.fromEntries(raw);
  const submit=f.querySelector("button.primary"),err=f.querySelector(".error"),busy=f.querySelector(".busy");
  submit.disabled=true;err.textContent="";busy.textContent=({publish:"Preparando as cópias e validando a marca antes da distribuição…",import:"Importando e analisando o áudio…",investigate:"Analisando o arquivo…"}[operation]||"");
  try{
    let result;
    if(operation==="import"||operation==="investigate"){
      const file=data.file;delete data.file;data.suffix=file.name.includes(".")?"."+file.name.split(".").pop().toLowerCase():"";
      data.speed=raw.has("speed");
      if(file.size>512*1024**2)throw new Error("O máximo por arquivo é 512 MiB.");
      const bytes=new TextEncoder().encode(JSON.stringify(data));
      result=await api(operation,undefined,{"X-Studio-Metadata":btoa(String.fromCharCode(...bytes))},file);
    }else{
      if(operation==="playlist")data.items=raw.getAll("items");
      if(operation==="share"){data.versions=raw.getAll("versions");data.playlists=raw.getAll("playlists");data.allowSeek=raw.has("allowSeek");data.expiresAt=data.expiresAt?new Date(data.expiresAt).toISOString():"";}
      result=await api(operation,data);
    }
    if(operation==="login")csrf=result.csrf;
    if(operation==="investigate")report=result;
    if(modal.open)modal.close();
    await refresh();
    if(operation==="publish")showLink(result);
    else if(operation==="import"){panel=0;sub="ativas";filter="";draw();preview(result.id,false);toast("Demo importada. Aperte play para ouvir.");}
    else if(operation==="recipient"&&data.returnVersion)shareForm(data.returnVersion,result.id);
    else if(operation==="share")shareDetail(result.id);
    else if(operation!=="login" && operation!=="investigate")toast("Alterações salvas.");
  }catch(error){err.textContent=error.message;}finally{busy.textContent="";submit.disabled=false;}
});
refresh().catch(err=>{if(!state)login();else toast(err.message);});
