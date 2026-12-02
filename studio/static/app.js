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
const panelRoutes = ["demos","convites","destinatarios","historico","rastreamento","configuracoes"];
const paths = [
  '<path d="M3 8v8m4-12v16m5-13v10m5-14v18m4-13v8"/>',
  '<path d="M9 15l6-6m-4-2 2-2a4 4 0 0 1 6 6l-3 3m-3 3-2 2a4 4 0 0 1-6-6l3-3"/>',
  '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2m1-15a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5"/>',
  '<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>',
  '<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6m-14-11h2l1-2 1 4 1-2h2"/>',
  '<path d="M3 7h5m4 0h9M3 17h9m4 0h5"/><circle cx="10" cy="7" r="2"/><circle cx="14" cy="17" r="2"/>'
];
let state, csrf = "", panel = 0, sub = "ativas", filter = "", report = null, selectedHistory = "", remoteHistory = null;
let activeDemoId = "", activeVersionDuration = 0;
let noticeTimer;
const speakerIcon = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 10h4l5-4v12l-5-4H3z M16 9q4 3 0 6"/></svg>';
const mutedIcon = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 10h4l5-4v12l-5-4H3z M16 9l6 6m0-6-6 6"/></svg>';
const playIcon = '<svg aria-hidden="true" class="play-glyph" viewBox="0 0 24 24"><path d="m8 5 11 7-11 7z"/></svg>';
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
    choice.setAttribute("aria-label",item.textContent);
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
const modeName = x => ({link:"Link individual",code:"Link e código",email:"Código por e-mail",google:"Entrar com Google"}[x]||x);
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
function navigateTo(index, focus=true){
  panel=index;
  const target="#"+panelRoutes[index];
  if(location.hash!==target)window.history.pushState(null,"",target);
  draw();
  if(focus){
    const heading=root.querySelector("h1");
    heading.tabIndex=-1;
    heading.focus();
  }
}
function restoreNavigation(){
  panel=Math.max(0,panelRoutes.indexOf(location.hash.slice(1).split("/")[0]));
}
function restoreDetails(){
  const demo=location.hash.match(/^#demos\/([a-f0-9-]{36})\/versoes$/)?.[1];
  const recipient=location.hash.match(/^#destinatarios\/([a-f0-9-]{36})$/)?.[1];
  if(demo&&at("demos",demo))demoDetail(demo,false);
  if(recipient&&at("recipients",recipient))recipientDetail(recipient,false);
}
restoreNavigation();
window.addEventListener("popstate",()=>{
  if(!state)return;
  if(modal.open)modal.close();
  restoreNavigation();draw();restoreDetails();
});
modal.addEventListener("close",()=>{
  if(!modal.open&&location.hash.includes("/"))window.history.replaceState(null,"",location.hash.split("/")[0]);
});
function navigation(mobile=false){
  function group(label, indexes){
    return '<div class="nav-group"><h2>'+label+'</h2>'+indexes.map(i=>
      '<button data-act="nav" data-id="'+i+'" '+(i===panel?'aria-current="page"':'')+'>'+icon(i)+'<span>'+panels[i]+'</span></button>'
    ).join("")+'</div>';
  }
  return '<div class="nav-head">'+brand+(mobile?button("hide-menu","Fechar"):"")+'</div>'+
    '<div class="workspace"><img src="/room.webp" alt=""><div><small>Estúdio local</small><strong>'+e(state.settings.brand)+'</strong></div></div>'+
    '<nav aria-label="Painel">'+group("Biblioteca",[0,1,2])+group("Administração",[3,4,5])+'</nav>'+
    '<div class="sidefoot"><a href="/design-system" rel="noopener" target="_blank">Componentes</a>'+button("logout","Sair do estúdio")+'</div>';
}
function draw(){
  const content=[library,shares,recipients,accessHistoryView,forensics,settings][panel]();
  const activeCount=String(state.demos.filter(d=>!d.archived).length).padStart(2,"0");
  root.innerHTML='<div class="layout"><aside class="sidebar">'+navigation()+'</aside>'+
    '<main><header class="top"><button class="menu-trigger" data-act="show-menu" aria-controls="navigation" aria-haspopup="dialog"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 6h18M3 12h18M3 18h18"/></svg>Menu</button><span class="crumb">Estúdio <span aria-hidden="true">/</span> <b>'+panels[panel]+'</b></span><span class="top-meta">Acervo privado · '+activeCount+' demos</span></header><section class="page">'+content+'</section></main></div>';
  enhanceSelects(root);
}
function libraryRows(){
  if(sub==="playlists"){
    const list=state.playlists.filter(p=>p.title.toLocaleLowerCase().includes(filter.toLocaleLowerCase()));
    return list.map(p=>row(p.title,state.playlistItems.filter(i=>i.playlist_id===p.id).length+" demos",button("edit-playlist","Editar",p.id),0,["edit-playlist",p.id])).join("")||empty(0,"Nenhuma playlist","Agrupe demos para compartilhá-las na sequência escolhida.");
  }
  const list=state.demos.filter(d=>!!d.archived===(sub==="arquivadas") && d.title.toLocaleLowerCase().includes(filter.toLocaleLowerCase()));
  if(!list.length){
    return empty(0,filter?"Nenhum resultado":sub==="ativas"?"Sua biblioteca está vazia":"Nenhuma demo arquivada",filter?"Tente buscar por outro título.":sub==="ativas"?"Importe uma demo para criar sua primeira versão.":"As demos arquivadas aparecem aqui.");
  }
  const head='<div class="demo-table-head" aria-hidden="true"><span>#</span><span>Título</span><span>Versão principal</span><span class="col-dur">Duração</span><span class="col-act">Ações</span></div>';
  return head+list.map((d,idx)=>{
    const vs=versions(d.id),v=vs[0];
    if(!v)return row(d.title,"Nenhuma versão",button("import","Adicionar versão",d.id));
    const num=String(idx+1).padStart(2,"0");
    const countLabel=vs.length===1?"1 versão":vs.length+" versões";
    const meta=d.description?countLabel+" · "+d.description:countLabel;
    const playing=activeDemoId===d.id;
    return '<div class="demo-row'+(playing?' is-playing':'')+'" data-demo-id="'+e(d.id)+'"><div class="demo-index-cell"><span class="demo-num" aria-hidden="true">'+num+'</span><button type="button" class="play-demo" data-act="listen" data-id="'+e(v.id)+'" aria-label="Ouvir '+e(d.title)+'">'+playIcon+'</button></div><div class="demo-title-col">'+
      button("listen",d.title,v.id,"track-title")+'<div class="demo-meta-sub">'+e(meta)+'</div></div><div class="demo-version-col">'+e(v.label)+'</div><div class="demo-dur-col">'+duration(v.duration)+'</div><div class="actions">'+
      (!d.archived?button("share-track","Compartilhar",v.id,""):"")+button("detail","Versões e detalhes",d.id)+'</div></div>';
  }).join("");
}
function library(){
  const tabs=[["ativas","Ativas",state.demos.filter(d=>!d.archived).length],["arquivadas","Arquivadas",state.demos.filter(d=>d.archived).length],["playlists","Playlists",state.playlists.length]];
  return heading("Organize gravações inéditas, compare mixes no player e emita convites individuais.",sub==="playlists"?button("edit-playlist","+ Nova playlist","","primary"):button("import","+ Importar demo","","primary"))+
    '<div class="toolbar"><div class="tabs">'+tabs.map(([id,label,n])=>'<button data-act="sub" data-id="'+id+'" class="'+(id===sub?"active":"")+'">'+label+' <span class="count">'+String(n).padStart(2,"0")+'</span></button>').join("")+'</div><input id="search" type="search" aria-label="Buscar por título" placeholder="Buscar por título" value="'+e(filter)+'"></div><div id="library-rows">'+libraryRows()+'</div>';
}
function shares(){
  return heading("Convites individuais com marca forense e revogação imediata na distribuição.",button("new-share","+ Criar compartilhamento","","primary"))+
    state.shares.map(s=>row(s.recipient,[modeName(s.mode),statusName(s.status),s.max_plays?s.max_plays+" reproduções":"Reproduções ilimitadas",dt(s.expires_at)].join(" · "),button("share-detail","Gerenciar",s.id),1,["share-detail",s.id])).join("")+
    (state.shares.length?"":empty(1,"Nenhum compartilhamento","Escolha um destinatário e as versões que ele poderá ouvir."));
}
function recipients(){
  return heading("Pessoas autorizadas a receber suas gravações.",button("new-recipient","+ Adicionar destinatário","","primary"))+
    (state.recipients.map(r=>row(r.name,r.email||"Identificação manual",button("recipient-detail","Ver destinatário",r.id),2,["recipient-detail",r.id])).join("")||empty(2,"Nenhum destinatário","Cadastre uma identificação manual ou um nome e e-mail."));
}
function recipientDetail(id,updateRoute=true){
  const recipient=at("recipients",id);
  if(updateRoute)window.history.pushState(null,"","#destinatarios/"+encodeURIComponent(id));
  const shares=state.shares.filter(share=>share.recipient_id===id);
  dialog(recipient.name,'<nav class="detail-crumb" aria-label="Localização"><ol><li>Biblioteca</li><li><a href="#destinatarios" data-act="close">Destinatários</a></li><li aria-current="page">'+e(recipient.name)+'</li></ol></nav>'+
    facts([["E-mail",recipient.email||"Sem e-mail cadastrado"],["Convites",shares.length]])+
    '<section class="tool"><h3>Convites da pessoa</h3>'+
    (shares.map(share=>row(modeName(share.mode),statusName(share.status),button("share-detail","Ver convite",share.id))).join("")||
      '<p>Nenhum convite foi criado para esta pessoa.</p>')+'</section>');
}
function remoteRows(events){
  const labels={session_opened:"Entrada na sala",play:"Reprodução iniciada",replay:"Nova reprodução"};
  return events.map(i=>row(labels[i.kind]||i.kind,dt(i.at)+(i.trackId?" · "+(at("versions",i.trackId)?.label||i.trackId):""))).join("")||'<p class="soft">Nenhum evento registrado.</p>';
}
function accessHistoryView(){
  return heading("Atividade administrativa local e eventos de acesso da distribuição.")+
    '<label>Origem<select id="history-share">'+option("","Estúdio local",!selectedHistory)+state.shares.filter(s=>s.status!=="draft").map(s=>option(s.id,s.recipient+" · "+dt(s.created),s.id===selectedHistory)).join("")+'</select></label><div class="audit">'+
    (selectedHistory?(remoteHistory?remoteRows(remoteHistory.events):'<p class="soft">Consultando distribuição…</p>')+
      (remoteHistory?.nextBefore?button("more-history","Eventos anteriores"):""):
      state.history.map(h=>row(h.action,dt(h.created)+(h.resource?" · "+h.resource:""))).join("")||empty(3,"Histórico vazio","As operações do estúdio aparecem aqui."))+'</div>';
}
function forensics(){
  let out=heading("Compare a marca de uma gravação com os convites emitidos.")+
    forms("investigate",fileInput+'<label class="check"><input type="checkbox" name="speed"> Verificar alterações de velocidade</label><small>Ative esta opção se a gravação parecer acelerada ou mais lenta. A análise pode demorar mais.</small>',"Analisar arquivo");
  if(!report)return out;
  const labels={match:"Correspondência válida",no_mark:"Nenhuma marca detectada",inconclusive:"Resultado inconclusivo"};
  out+='<section class="section report"><h2>'+labels[report.status]+'</h2>'+facts([["SHA-256",report.sha256],["Identificadores detectados",report.candidates.join(", ")||"Nenhum"]]);
  if(report.status==="inconclusive")out+='<p class="soft">O detector não conseguiu associar o sinal com segurança. Se possível, analise um trecho mais longo ou confira alterações de velocidade.</p>';
  for(const m of report.matches){
    out+=facts([["Gravação",m.title+" · "+m.label],["Destinatário",m.recipient],["Compartilhamento",m.share_id],["Modalidade",modeName(m.mode)],["Criação",dt(m.created)]])+
      '<details><summary>Histórico de acesso</summary>'+(m.events?remoteRows(m.events):'<p class="soft">Distribuição indisponível.</p>')+'</details>';
  }
  return out+'<p class="soft">A correspondência identifica a cópia emitida. A autoria do vazamento exige outras evidências.</p><details><summary>Saída do detector</summary><pre>'+e(report.raw)+'</pre></details></section>';
}
function settings(){
  return heading("Personalize o estúdio e mantenha uma cópia privada dos seus dados.")+
    forms("settings",textInput("Nome da banda no estúdio","brand",state.settings.brand,"required maxlength=80")+textInput("Retenção do histórico local (dias)","retention",state.settings.retention,"required type=number min=1 max=365"),"Salvar alterações")+
    '<div class="section tool"><h2>Distribuição</h2><p>Consulte o armazenamento e as operações contabilizadas pelo Worker.</p>'+button("usage","Consultar uso")+'<div id="usage"></div></div>'+
    '<div class="tool"><h2>Backup e recuperação</h2><p>O backup reúne a biblioteca, os originais, os registros de marcação e as chaves. Ele será salvo no armazenamento privado do estúdio. A recuperação é feita pelo terminal com o estúdio parado.</p>'+button("backup","Criar backup")+'<div id="backup-result" role="status"></div></div>';
}
function syncActiveDemo(){
  for(const row of document.querySelectorAll(".demo-row")){
    row.classList.toggle("is-playing",!!activeDemoId&&row.dataset.demoId===activeDemoId);
  }
}
function stopPreview(){
  activeDemoId="";activeVersionDuration=0;syncActiveDemo();
  audio.pause();audio.removeAttribute("src");audio.load();listen.hidden=true;
  versionPicker.replaceChildren();
  syncSelect(versionPicker);
  updatePreview();
  listen.dispatchEvent(new CustomEvent("studio-track",{detail:null}));
}
function preview(id,play=true){
  const v=at("versions",id);
  if(!v)return;
  const d=at("demos",v.demo_id);
  activeDemoId=d.id;activeVersionDuration=v.duration||0;syncActiveDemo();
  document.querySelector("#listen-title").textContent=d.title;
  versionPicker.innerHTML=versions(d.id).map(item=>option(item.id,item.label,item.id===id)).join("");
  syncSelect(versionPicker);
  listen.querySelector('[data-act="share-current"]').hidden=!!d.archived;
  listen.hidden=false;
  const src="/api/preview/"+encodeURIComponent(id);
  if(audio.getAttribute("src")!==src)audio.src=src;
  updatePreview();
  listen.dispatchEvent(new CustomEvent("studio-track",{detail:{id:v.id,duration:v.duration}}));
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
  const displayDuration=durationSeconds||activeVersionDuration;
  playControl.setAttribute("aria-label",audio.paused?"Reproduzir":"Pausar");
  playControl.classList.toggle("is-playing",!audio.paused);
  seekControl.disabled=!durationSeconds;
  seekControl.max=durationSeconds||1;
  seekControl.value=audio.currentTime;
  seekControl.setAttribute("aria-valuetext",duration(audio.currentTime));
  listen.querySelector("#preview-time").textContent=duration(audio.currentTime)+" / "+duration(displayDuration);
  muteControl.innerHTML=audio.muted?mutedIcon:speakerIcon;
  muteControl.setAttribute("aria-pressed",String(audio.muted));
  muteControl.setAttribute("aria-label",audio.muted?"Ativar som":"Silenciar");
  muteControl.title=audio.muted?"Ativar som":"Silenciar";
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
function demoDetail(id,updateRoute=true){
  const d=at("demos",id);
  if(updateRoute)window.history.pushState(null,"","#demos/"+encodeURIComponent(id)+"/versoes");
  dialog(d.title,'<nav class="detail-crumb" aria-label="Localização"><ol><li>Biblioteca</li><li><a href="#demos" data-act="close">Demos</a></li><li aria-current="page">Versões</li></ol></nav><p class="muted">'+e(d.description||"Cada versão é uma gravação ou mix desta demo.")+'</p><div class="section"><h3>Versões</h3>'+
    versions(id).map(v=>'<div class="tool"><div class="topline"><strong>'+e(v.label)+' · '+duration(v.duration)+'</strong>'+button("listen","Ouvir versão",v.id)+'</div><details><summary>Informações do arquivo</summary>'+facts([["Importada em",dt(v.created)],["SHA-256",v.sha256],["ID da versão",v.id]])+'</details></div>').join("")+'</div><div class="actions">'+(!d.archived?button("import","Nova versão",id,"primary"):"")+button("archive",d.archived?"Restaurar":"Arquivar",id)+button("delete","Excluir",id,"danger")+'</div>'+
    (!d.archived?'<p class="soft">Arquivar retira a demo da seleção de novos convites e mantém as versões no acervo.</p>':""));
}
function importForm(id){
  const d=at("demos",id);
  dialog(d?"Nova versão · "+d.title:"Importar demo",forms("import",fileInput+(d?'<input type="hidden" name="demo_id" value="'+e(id)+'">':textInput("Título","title","","required maxlength=180")+'<label>Descrição (opcional)<textarea name="description" maxlength="1500" rows="2"></textarea></label>')+
    textInput("Versão","label","v"+(d?versions(id).length+1:1),"required maxlength=80")+'<small>Use um nome curto para identificar a gravação ou o mix.</small>',"Importar"));
}
function recipientForm(){
  dialog("Adicionar destinatário",forms("recipient",textInput("Nome ou identificação","name","","required maxlength=180")+
    textInput("E-mail (opcional)","email","","type=email maxlength=254"),"Adicionar"));
}
function playlistForm(id){
  const p=at("playlists",id), selected=state.playlistItems.filter(i=>i.playlist_id===id).map(i=>i.demo_id);
  const ordered=[...selected,...state.demos.filter(d=>!selected.includes(d.id)).map(d=>d.id)].map(i=>at("demos",i)).filter(d=>d&&!d.archived);
  if(!ordered.length){dialog("Nova playlist","<p>Importe uma demo ativa para montar uma playlist.</p>");return;}
  const boxes=ordered.map(d=>'<div class="topline"><label class="check"><input name="items" type="checkbox" value="'+e(d.id)+'" '+(selected.includes(d.id)?"checked":"")+'>'+e(d.title)+'</label>'+button("move-up","Subir",d.id)+'</div>').join("");
  dialog(p?"Editar playlist":"Nova playlist",forms("playlist",'<input type="hidden" name="id" value="'+e(id)+'">'+textInput("Título","title",p?.title||"","required maxlength=180")+'<fieldset><legend>Demos em ordem de reprodução</legend><div class="choices">'+boxes+'</div></fieldset>',"Salvar playlist"));
}
const shareSteps = [["content","Conteúdo"],["recipient","Destinatário"],["access","Acesso"],["review","Revisão"]];
const shareMethods = {
  link: "Quem tiver o link individual pode entrar sem verificação de identidade.",
  code: "A pessoa precisa do link e de um código fixo que você fornece.",
  email: "A sala envia um código temporário ao e-mail autorizado.",
  google: "A pessoa entra com a conta Google vinculada ao e-mail autorizado."
};
const shareProcessing = "O estúdio está preparando, marcando, validando e enviando as cópias para a sala de escuta.";
let shareDraft = null;

function shareBreadcrumb(current){
  return '<nav aria-label="Localização do convite" class="share-breadcrumb"><ol><li>Administração</li><li>Convites</li><li aria-current="page">'+e(current)+'</li></ol></nav>';
}
function trackLabel(v){
  const demo=at("demos",v.demo_id);
  return demo?demo.title+" · "+v.label:v.label;
}
function shareTrackIds(draft){
  const active = state.demos.filter(d=>!d.archived);
  const expanded = draft.playlists.flatMap(id=>state.playlistItems.filter(item=>item.playlist_id===id)
    .map(item=>active.some(d=>d.id===item.demo_id)?versions(item.demo_id)[0]?.id:null).filter(Boolean));
  return [...new Set([...draft.versions,...expanded])];
}
function shareTrackList(ids){
  return ids.length?'<ul class="share-track-list">'+ids.map(id=>'<li>'+e(trackLabel(at("versions",id)))+'</li>').join("")+'</ul>':"";
}
function shareSummary(draft){
  const recipient = at("recipients",draft.recipient);
  return {
    recipient:recipient?.name, email:shareNeedsEmail(draft.mode)?recipient?.email:"",
    mode:draft.mode, maxPlays:draft.maxPlays, maxSessions:draft.maxSessions, sessionMinutes:draft.sessionMinutes,
    expiresAt:draft.expiresAt, allowSeek:draft.allowSeek, trackIds:shareTrackIds(draft),
  };
}
function savedShareSummary(s){
  return {
    recipient:s.recipient, email:s.email, mode:s.mode, maxPlays:s.max_plays, maxSessions:s.max_sessions,
    sessionMinutes:s.session_minutes, expiresAt:s.expires_at, allowSeek:s.allow_seek,
    trackIds:(state.shareTracks||[]).filter(item=>item.share_id===s.id && at("versions",item.version_id)).map(item=>item.version_id),
  };
}
function shareFacts(summary){
  return facts([["Destinatário",summary.recipient],...(summary.email?[["E-mail autorizado",summary.email]]:[]),
    ["Modalidade",modeName(summary.mode)],["Reproduções",summary.maxPlays?summary.maxPlays+" reproduções":"Ilimitadas"],
    ["Sessões simultâneas",summary.maxSessions],["Duração da sessão",summary.sessionMinutes+" min"],
    ["Busca na faixa",summary.allowSeek?"Permitida":"Desativada"],["Expiração",dt(summary.expiresAt)]]);
}
function shareNeedsEmail(mode){
  return mode==="email"||mode==="google";
}
function shareCode(code="",locked=false){
  return textInput("Código a fornecer ao destinatário","code",code,
    "type=password required minlength=6 maxlength=64 autocomplete=new-password"+(locked?" readonly":""))+
    '<p class="share-hint">'+(locked?"A nova tentativa usa o mesmo código do rascunho.":"Use de 6 a 64 caracteres e envie o código por um canal separado do link.")+'</p>';
}
function shareForm(version=""){
  const hasTracks=state.demos.some(d=>!d.archived && versions(d.id).length);
  if(!hasTracks){
    dialog("Criar convite",'<div class="share-detail">'+shareBreadcrumb("Novo convite")+
      '<p>Importe uma demo para escolher a primeira versão do convite.</p><div class="actions">'+button("import","Importar demo","","primary")+'</div></div>');
    return;
  }
  shareDraft={
    step:0, versions:version?[version]:[], playlists:[], filter:"", listOpen:false,
    recipient:state.recipients.length===1?state.recipients[0].id:"", adding:!state.recipients.length, name:"", email:"",
    mode:"link", expiresAt:"", maxPlays:"", maxSessions:"1", sessionMinutes:"60", allowSeek:true,
    advanced:false, code:"", requestId:"", draftId:"", pending:false,
  };
  showShareStep();
}
function shareContent(draft){
  const matches = text=>text.toLocaleLowerCase("pt-BR").includes(draft.filter.trim().toLocaleLowerCase("pt-BR"));
  const cards=state.demos.filter(d=>!d.archived).flatMap(d=>versions(d.id).map(v=>{
    const title=trackLabel(v);
    return '<label class="check share-version" data-share-version data-title="'+e(title)+'" '+(matches(title)?"":"hidden")+
      '><input type="checkbox" name="versions" aria-label="'+e(title)+'" value="'+e(v.id)+'" '+(draft.versions.includes(v.id)?"checked":"")+
      '><span><strong>'+e(d.title)+'</strong><span>'+e(v.label)+'</span></span><small aria-hidden="true">'+duration(v.duration)+'</small></label>';
  })).join("");
  const lists=state.playlists.filter(p=>shareTrackIds({versions:[],playlists:[p.id]}).length).map(p=>
    '<label class="check share-version"><input type="checkbox" name="playlists" value="'+e(p.id)+'" '+(draft.playlists.includes(p.id)?"checked":"")+'><span>'+e(p.title)+'</span></label>').join("");
  return '<div class="share-content-controls">'+textInput("Buscar versões","filter",draft.filter,'type=search placeholder="Título ou versão"')+
    '<p class="share-selection" data-share-count role="status"></p></div><fieldset class="share-fieldset"><legend class="share-sr">Versões disponíveis</legend>'+
    '<div class="share-versions">'+cards+'</div><p class="share-hint" data-share-no-match hidden>Nenhuma versão corresponde à busca.</p></fieldset>'+
    (lists?'<details class="share-disclosure" '+(draft.listOpen?"open":"")+'><summary>Incluir playlists</summary><p class="share-hint">Inclui a versão mais recente de cada demo ativa na playlist.</p><div class="share-versions">'+lists+'</div></details>':"");
}
function shareRecipient(draft){
  const existing = state.recipients.length?
    '<label>Destinatário<select name="recipient">'+option("","Selecione uma pessoa",!draft.recipient)+
    state.recipients.map(r=>option(r.id,r.name+(r.email?" · "+r.email:""),r.id===draft.recipient)).join("")+'</select></label>':"";
  if(!draft.adding){
    return existing+'<div class="actions">'+button("share-add-recipient","Cadastrar destinatário")+'</div>';
  }
  return '<div class="share-fields">'+textInput("Nome ou identificação","name",draft.name,"required maxlength=180")+
    textInput("E-mail (opcional)","email",draft.email,"type=email maxlength=254 autocomplete=email")+
    '</div><p class="share-hint">O e-mail é necessário para usar código por e-mail ou acesso com Google.</p>'+
    (existing?'<div class="actions">'+button("share-select-recipient","Escolher pessoa já cadastrada")+'</div>':"");
}
function shareAccess(draft){
  const methods = Object.entries(shareMethods).map(([mode,description])=>
    '<label class="share-method"><input type="radio" name="mode" value="'+mode+'" aria-label="'+modeName(mode)+
    '" aria-describedby="share-method-'+mode+'" '+(draft.mode===mode?"checked":"")+'><span><strong>'+modeName(mode)+
    '</strong><span id="share-method-'+mode+'">'+description+'</span></span></label>').join("");
  return '<fieldset class="share-fieldset"><legend class="share-sr">Modalidade de acesso</legend><div class="share-methods">'+methods+
    '</div><p class="share-hint share-method-note" data-share-method-note></p></fieldset>'+
    '<details class="share-disclosure" '+(draft.advanced?"open":"")+'><summary>Ajustar validade e limites</summary>'+
    '<div class="share-fields">'+textInput("Expiração (horário local)","expiresAt",draft.expiresAt,"type=datetime-local")+
    textInput("Limite de reproduções","maxPlays",draft.maxPlays,'type=number min=1 max=10000 placeholder="Ilimitadas"')+
    textInput("Sessões simultâneas","maxSessions",draft.maxSessions,"type=number min=1 max=10 required")+
    textInput("Duração da sessão (minutos)","sessionMinutes",draft.sessionMinutes,"type=number min=1 max=1440 required")+
    '</div><label class="check share-seek"><input type="checkbox" name="allowSeek" '+(draft.allowSeek?"checked":"")+
    '>Permitir busca na faixa</label><p class="share-hint">Uma reprodução conta ao começar a escuta. Pausar e retomar na mesma sessão mantém a reprodução. Limite sessões simultâneas para controlar quantos acessos podem ficar abertos ao mesmo tempo. Ao expirar, o convite deixa de dar acesso.</p></details>';
}
function shareReview(draft){
  const summary=shareSummary(draft);
  return '<div class="share-review"><div><h4>Versões autorizadas</h4>'+shareTrackList(summary.trackIds)+
    '</div><div>'+shareFacts(summary)+'</div></div>'+
    (draft.mode==="code"?'<div class="share-code">'+shareCode(draft.code,!!draft.draftId)+'</div>':"")+
    '<p class="share-hint">Cada versão recebe uma marca individual vinculada a este convite. A cópia é validada antes de ficar disponível na sala.</p>';
}
function shareSidebar(draft){
  const recipient=at("recipients",draft.recipient);
  return '<section class="share-summary" aria-label="Resumo do convite"><h4>Resumo do convite</h4><dl>'+
    '<dt>Conteúdo</dt><dd data-share-side-count>'+shareCount(shareTrackIds(draft).length)+'</dd>'+
    (draft.step>0 && recipient?'<dt>Destinatário</dt><dd>'+e(recipient.name)+'</dd>':"")+
    (draft.step===2?'<dt>Modalidade</dt><dd data-share-side-mode>'+modeName(draft.mode)+'</dd>':"")+
    '<dt>Marca forense</dt><dd>Individual por faixa</dd>'+
    '</dl></section>';
}
function showShareStep(error=""){
  const draft=shareDraft;
  const [step,title]=shareSteps[draft.step];
  const descriptions=[
    "Selecione até 20 versões para este convite.",
    draft.adding?"Cadastre a pessoa que vai receber o link.":"Escolha quem vai receber o link.",
    "Defina como a pessoa entra na sala e as restrições das cópias.",
    "Confira as versões autorizadas e as condições de acesso."
  ];
  const stepper='<ol class="share-stepper" aria-label="Etapas do convite">'+shareSteps.map(([id,label],index)=>{
    const current=index===draft.step, finished=index<draft.step;
    const indicator='<span class="share-step-number" aria-hidden="true">'+(finished?'✓':String(index+1).padStart(2,'0'))+'</span><span>'+label+'</span>';
    return '<li '+(current?'aria-current="step"':"")+' class="'+(finished?"share-step-complete":"")+'">'+
      (finished&&!draft.draftId?'<button type="button" data-act="share-step" data-id="'+index+'" aria-label="'+label+', concluída">'+indicator+'</button>':
        '<span class="share-step-label">'+indicator+(finished?'<span class="share-sr">, concluída</span>':"")+'</span>')+'</li>';
  }).join("")+'</ol>';
  const action=draft.step===3?(draft.draftId?"Tentar publicar novamente":"Marcar, validar e publicar"):
    draft.step===1&&draft.adding?"Cadastrar e selecionar":"Continuar";
  dialog("Criar convite",'<div class="share-flow">'+shareBreadcrumb("Novo convite")+stepper+
    '<form data-form="share-wizard"><section class="share-step'+(draft.step===3?" share-step-review":"")+'" data-share-step="'+step+
    '" aria-labelledby="share-step-title"><div class="share-step-body"><h3 id="share-step-title" tabindex="-1">'+title+
    '</h3><p class="share-step-intro">'+descriptions[draft.step]+'</p>'+
    [shareContent,shareRecipient,shareAccess,shareReview][draft.step](draft)+'</div>'+
    (draft.step===3?"":shareSidebar(draft))+'</section><div class="share-footer"><div class="error" role="alert" tabindex="-1"></div>'+
    '<div class="share-progress" data-share-progress hidden><span class="share-spinner" aria-hidden="true"></span>'+
    '<div><strong data-share-status></strong><p data-share-progress-detail></p></div></div><div class="share-sr" role="status" data-share-live></div><div class="share-footer-actions">'+
    (draft.draftId?button("close","Voltar ao estúdio"):draft.step?button("share-step","Voltar",String(draft.step-1)):"<span></span>")+
    '<button class="primary">'+action+'</button></div></div></form></div>');
  const form=modal.querySelector("[data-form=share-wizard]");
  if(draft.step===0)updateShareContent(form);
  if(draft.step===2)updateShareMethod(form);
  modal.scrollTop=0;
  modal.querySelector("#share-step-title").focus({preventScroll:true});
  if(error)shareError(form,error);
}
function shareCount(n){
  return n===1?"1 versão selecionada":n+" versões selecionadas";
}
function readShareStep(form){
  const draft=shareDraft,raw=new FormData(form);
  switch(draft.step){
    case 0:
      Object.assign(draft,{versions:raw.getAll("versions"),playlists:raw.getAll("playlists"),filter:raw.get("filter"),
        listOpen:!!form.querySelector("details[open]")});
      break;
    case 1:
      if(draft.adding)Object.assign(draft,{name:raw.get("name"),email:raw.get("email")});
      else draft.recipient=raw.get("recipient");
      break;
    case 2:
      Object.assign(draft,Object.fromEntries(raw),{allowSeek:raw.has("allowSeek"),advanced:!!form.querySelector("details[open]")});
      break;
    case 3:
      if(raw.has("code"))draft.code=raw.get("code");
      break;
  }
}
function updateShareContent(form){
  const draft=shareDraft, term=draft.filter.trim().toLocaleLowerCase("pt-BR");
  let matches=0;
  for(const row of form.querySelectorAll("[data-share-version]")){
    row.hidden=!row.dataset.title.toLocaleLowerCase("pt-BR").includes(term);
    if(!row.hidden)matches++;
  }
  form.querySelector("[data-share-no-match]").hidden=!!matches;
  const label=shareCount(shareTrackIds(draft).length);
  form.querySelector("[data-share-count]").textContent=label;
  form.querySelector("[data-share-side-count]").textContent=label;
}
function updateShareMethod(form){
  const draft=shareDraft, email=at("recipients",draft.recipient)?.email;
  const note=form.querySelector("[data-share-method-note]");
  let message="";
  if(shareNeedsEmail(draft.mode))message=email?"O e-mail autorizado é "+email+".":"Volte à etapa Destinatário e escolha uma pessoa com e-mail.";
  if(draft.mode==="google" && email)message+=" Requer configuração do Google na distribuição.";
  note.textContent=message;
  form.querySelector("[data-share-side-mode]").textContent=modeName(draft.mode);
}
function shareError(form,message){
  const error=form.querySelector(".error");
  error.textContent=message;
  if(message)error.focus();
}
function shareBusy(form,title="",detail=""){
  form.querySelector("[data-share-progress]").hidden=!title;
  form.querySelector("[data-share-status]").textContent=title;
  form.querySelector("[data-share-progress-detail]").textContent=detail;
  form.querySelector("[data-share-live]").textContent=[title,detail].filter(Boolean).join(". ");
  for(const button of modal.querySelectorAll("button"))button.disabled=!!title;
  form.querySelector(".share-step").inert=!!title;
}
async function advanceShare(form){
  const draft=shareDraft;
  if(!draft||draft.pending)return;
  readShareStep(form);
  shareError(form,"");
  if(draft.step===0){
    const count=shareTrackIds(draft).length;
    if(!count||count>20)return shareError(form,count?"Selecione no máximo 20 versões.":"Selecione pelo menos uma versão ou playlist com faixas ativas.");
  }
  if(draft.step===1){
    if(draft.adding){
      if(!draft.name.trim())return shareError(form,"Informe o nome ou a identificação da pessoa.");
      draft.pending=true;
      shareBusy(form,"Cadastrando destinatário");
      try{
        const person={name:draft.name.trim(),email:draft.email.trim()};
        const result=await api("recipient",person);
        if(shareDraft!==draft)return;
        const saved={id:result.id,...person};
        state.recipients=[...state.recipients,saved].sort((a,b)=>a.name.localeCompare(b.name,"pt-BR"));
        draft.recipient=saved.id;
        draft.adding=false;
        draft.name=draft.email="";
        if(panel===2)draw();
        showShareStep();
      }catch(error){
        shareBusy(form);
        shareError(form,error.message);
      }finally{draft.pending=false;}
      return;
    }
    if(!at("recipients",draft.recipient))return shareError(form,"Selecione o destinatário do convite.");
  }
  if(draft.step===2){
    if(shareNeedsEmail(draft.mode)&&!at("recipients",draft.recipient)?.email){
      return shareError(form,"Esta modalidade exige um e-mail autorizado. Volte e selecione ou cadastre outro destinatário.");
    }
    if(draft.expiresAt&&!(new Date(draft.expiresAt).getTime()>Date.now())){
      return shareError(form,"Escolha uma data e hora futuras para a expiração.");
    }
  }
  if(draft.step<3){
    draft.step++;
    showShareStep();
    return;
  }
  if(draft.mode==="code"&&(draft.code.trim()!==draft.code||[...draft.code].length<6)){
    return shareError(form,"Use um código de 6 a 64 caracteres, sem espaços nas extremidades.");
  }
  draft.pending=true;
  try{
    if(!draft.draftId){
      shareBusy(form,"Salvando rascunho");
      const {recipient,mode,maxPlays,maxSessions,sessionMinutes,allowSeek}=draft;
      draft.requestId ||= crypto.randomUUID();
      const result=await api("share",{id:draft.requestId,recipient,mode,versions:shareTrackIds(draft),maxPlays,maxSessions,sessionMinutes,allowSeek,
        expiresAt:draft.expiresAt?new Date(draft.expiresAt).toISOString():""});
      draft.draftId=result.id;
    }
    shareBusy(form,"Processando publicação",shareProcessing);
    const result=await api("publish",{id:draft.draftId,...(draft.mode==="code"?{code:draft.code}:{})});
    if(shareDraft!==draft)return;
    showLink(result,shareSummary(draft));
    refresh().catch(error=>toast(error.message));
  }catch(error){
    if(shareDraft===draft&&modal.open){
      draft.pending=false;
      showShareStep(error.message);
      if(draft.draftId)refresh().catch(refreshError=>toast(refreshError.message));
    }
  }finally{draft.pending=false;}
}
function moveShareStep(index){
  if(!shareDraft||shareDraft.pending||shareDraft.draftId||index<0||index>=shareDraft.step)return;
  readShareStep(modal.querySelector("[data-form=share-wizard]"));
  shareDraft.step=index;
  showShareStep();
}
function switchShareRecipient(adding){
  if(!shareDraft||shareDraft.pending||shareDraft.step!==1)return;
  readShareStep(modal.querySelector("[data-form=share-wizard]"));
  shareDraft.adding=adding;
  showShareStep();
}
function shareDetail(id){
  const s=at("shares",id), summary=savedShareSummary(s);
  dialog(s.recipient,'<div class="share-detail">'+shareBreadcrumb("Detalhes do convite")+
    '<div class="share-review"><div><h3>'+statusName(s.status)+'</h3>'+shareTrackList(summary.trackIds)+'</div><div>'+shareFacts(summary)+'</div></div>'+
    '<details class="share-disclosure"><summary>Informações do convite</summary>'+facts([["Criado em",dt(s.created)],["Identificador",s.id]])+'</details>'+
    (s.status==="draft"?forms("publish",'<input type="hidden" name="id" value="'+e(id)+'">'+(s.mode==="code"?shareCode():""),"Marcar, validar e publicar"):"")+
    '<div class="actions">'+(s.status==="active"?button("link","Exibir link",id,"primary"):"")+
    (s.status!=="revoked"?button("confirm-revoke","Revogar",id,"danger"):"")+'</div></div>');
}
function showLink(result,summary){
  shareDraft=null;
  dialog("Convite publicado",'<div class="share-result">'+shareBreadcrumb("Convite publicado")+
    '<p>Envie o link individual ao destinatário.'+(summary.mode==="code"?" Envie o código fixo por outro canal.":"")+'</p>'+
    '<div class="share-link"><label>Link do convite<input id="share-url" readonly spellcheck="false" value="'+e(result.url)+'"></label>'+
    button("copy","Copiar link","","primary")+'</div><div class="share-copy-feedback" role="status"></div>'+
    '<div class="share-review"><div><h3>Versões autorizadas</h3>'+shareTrackList(summary.trackIds)+'</div><div>'+shareFacts(summary)+'</div></div></div>');
  modal.querySelector("#share-url").focus({preventScroll:true});
}
async function copyShareLink(){
  const input=modal.querySelector("#share-url"),feedback=modal.querySelector(".share-copy-feedback");
  try{
    await navigator.clipboard.writeText(input.value);
    feedback.textContent="Link copiado.";
  }catch{
    input.select();
    feedback.textContent="O link foi selecionado. Use o comando de copiar do navegador.";
  }
}
modal.addEventListener("cancel",event=>{if(shareDraft?.pending)event.preventDefault();});
modal.addEventListener("close",()=>{if(!modal.open)shareDraft=null;});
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
    if(act==="close"){event.preventDefault();if(!shareDraft?.pending)modal.close();}
    else if(act==="show-menu"){drawer.innerHTML=navigation(true);drawer.showModal();drawer.querySelector('[aria-current="page"]').focus();}
    else if(act==="hide-menu"){drawer.close();}
    else if(act==="nav"){if(drawer.open)drawer.close();navigateTo(Number(id));}
    else if(act==="sub"){sub=id;filter="";draw();}
    else if(act==="import")importForm(id);
    else if(act==="listen"){if(modal.open)modal.close();preview(id);}
    else if(act==="stop-preview")stopPreview();
    else if(act==="share-current")shareForm(versionPicker.value);
    else if(act==="share-track")shareForm(id);
    else if(act==="detail")demoDetail(id);
    else if(act==="new-recipient")recipientForm();
    else if(act==="recipient-detail")recipientDetail(id);
    else if(act==="edit-playlist")playlistForm(id);
    else if(act==="new-share")shareForm();
    else if(act==="share-detail")shareDetail(id);
    else if(act==="share-step")moveShareStep(Number(id));
    else if(act==="share-add-recipient")switchShareRecipient(true);
    else if(act==="share-select-recipient")switchShareRecipient(false);
    else if(act==="more-history")await loadHistory(true);
    else if(act==="move-up"){const row=el.parentElement;if(row.previousElementSibling)row.parentElement.insertBefore(row,row.previousElementSibling);}
    else if(act==="link")showLink(await api("link",{id}),savedShareSummary(at("shares",id)));
    else if(act==="copy")await copyShareLink();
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
document.addEventListener("input",event=>{
  const input=event.target,form=input.form;
  if(!shareDraft||form?.dataset.form!=="share-wizard")return;
  if(shareDraft.step===0&&["filter","versions","playlists"].includes(input.name)){
    readShareStep(form);
    updateShareContent(form);
  }
  if(shareDraft.step===2&&input.name==="mode"){
    readShareStep(form);
    updateShareMethod(form);
  }
});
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
  if(operation==="share-wizard"){await advanceShare(f);return;}
  const submit=f.querySelector("button.primary"),err=f.querySelector(".error"),busy=f.querySelector(".busy");
  if(submit.disabled)return;
  submit.disabled=true;err.textContent="";busy.textContent=({publish:shareProcessing,import:"Importando e analisando o áudio…",investigate:"Analisando o arquivo…"}[operation]||"");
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
      result=await api(operation,data);
    }
    if(operation==="login")csrf=result.csrf;
    if(operation==="investigate")report=result;
    if(modal.open)modal.close();
    await refresh();
    if(operation==="publish")showLink(result,savedShareSummary(at("shares",data.id)));
    else if(operation==="import"){sub="ativas";filter="";navigateTo(0,false);preview(result.id,false);toast("Demo importada. Aperte play para ouvir.");}
    else if(operation!=="login" && operation!=="investigate")toast("Alterações salvas.");
  }catch(error){err.textContent=error.message;}finally{busy.textContent="";submit.disabled=false;}
});
refresh().then(restoreDetails).catch(err=>{if(!state)login();else toast(err.message);});
