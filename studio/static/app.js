import { transportPaths } from "./player-shared.mjs";

const root = document.querySelector("#root");
const accessAuth = document.documentElement.dataset.auth === "access";
const modal = document.querySelector("#dialog");
const deleteDialog = document.querySelector("#delete-dialog");
const listen = document.querySelector("#listen");
let audio = listen.querySelector("audio");
let standby = document.createElement("audio");
standby.muted=true;
standby.setAttribute("aria-hidden","true");
listen.append(standby);
const versionPicker = document.querySelector("#listen-version");
const notice = document.querySelector("#notice");
const drawer = document.querySelector("#navigation");
const narrow = window.matchMedia("(max-width: 720px)");
narrow.addEventListener("change", () => { if (drawer.open) drawer.close(); });
drawer.addEventListener("click", event => {
  if (event.target === drawer && event.clientX >= drawer.getBoundingClientRect().right) drawer.close();
});
drawer.addEventListener("close", () => { drawer.replaceChildren(); });
const panels = ["Faixas","Compartilhamentos","Destinatários","Histórico","Rastreamento","Configurações"];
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
let refreshSequence=0;
const sectionSequence=new Map();
const mutationSections={
  "track-edit":["demos","history"],
  "recipient-edit":["recipients","history"],
  import:["demos","versions","history"],
  playlist:["playlists","playlistItems","history"],
  publish:["shares","shareTracks","history"],
  recipient:["recipients","history"],
  settings:["settings","history"],
  investigate:["history"],
};
const deletionSections={
  demos:["demos","versions","playlistItems","artwork"],
  versions:["demos","versions"],
  playlists:["playlists","playlistItems","artwork"],
  recipients:["recipients"],
  shares:["shares","shareTracks"],
  history:["history"],
};
let historyRequest=null, historyError="";
const listPageSize=50;
const listPages=new Map();
let activeDemoId = "", activeVersionDuration = 0;
let activeVersionId="", standbyVersionId="", comparisonId="", switchRequest=null;
let noticeTimer;
const transportIcon = name => '<svg aria-hidden="true" class="transport-icon" data-icon="'+name+'" viewBox="0 0 24 24"><path d="'+transportPaths[name]+'"/></svg>';
const playIcon = transportIcon("play");
const librarySelection = new Set();
const deleteSelections = new Map();
const selectionAnchors = new Map();
let selectionMode="";
let selectingVersions=false;
let selectingRecipientShares=false;
let pendingDeletion;
const completedImports = new WeakMap();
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
const modeName = x => ({link:"Convite individual",code:"Convite com código fixo",email:"Código por e-mail",google:"Entrar com Google"}[x]||x);
const statusName = x => ({draft:"Rascunho",active:"Publicado",revoked:"Revogado",deleting:"Exclusão pendente"}[x]||x);
const dt = x => x ? new Date(typeof x==="number" && x<100000000000 ? x*1000 : x).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"}) : "Sem expiração";
const duration = n => Math.floor(n/60)+":"+String(Math.floor(n%60)).padStart(2,"0");
const fileInput = '<label>Arquivo de áudio<span class="file-picker"><span class="file-action" aria-hidden="true">Escolher arquivo</span><span class="file-name" aria-hidden="true">Nenhum arquivo selecionado</span><input type="file" name="file" accept=".wav,.flac,.mp3,.aif,.aiff,.ogg,.opus,.m4a,.aac" required></span></label><small>Mono ou estéreo · até 30 minutos e 512 MiB.</small>';
const imageInput = '<label>Imagem<span class="file-picker"><span class="file-action" aria-hidden="true">Escolher imagem</span><span class="file-name" aria-hidden="true">Nenhum arquivo selecionado</span><input type="file" name="file" accept="image/jpeg,image/png,image/webp" required></span></label><small>JPG, PNG ou WebP · até 8 MiB.</small>';
const formFooter = label => '<div class="error" role="alert"></div><div class="busy" role="status"></div><div class="actions"><button class="primary">'+label+'</button></div>';
const forms = (action,content,label,extra="") => '<form class="form" data-form="'+action+'" '+extra+'>'+content+formFooter(label)+'</form>';
const empty = (i,title,info) => '<div class="empty"><div class="filemark">'+icon(i)+'</div><h3>'+e(title)+'</h3><p>'+e(info)+'</p></div>';
const heading = (description,action="") => '<div class="heading"><div><h1>'+panels[panel]+'</h1><p class="subtitle">'+description+'</p></div>'+action+'</div>';
const row = (title,summary,actions="",i=null,titleAction=null) => '<div class="record"><div class="record-main">'+(i===null?"":'<span class="filemark">'+icon(i)+'</span>')+'<div><div class="name">'+(titleAction?button(titleAction[0],title,titleAction[1],"track-title"):e(title))+'</div><div class="sub">'+e(summary)+'</div></div></div><div class="actions">'+actions+'</div></div>';
const facts = pairs => '<dl class="facts">'+pairs.map(([k,v])=>'<dt>'+e(k)+'</dt><dd>'+e(v)+'</dd>').join("")+'</dl>';
const catalogIndexes = new WeakMap();
function catalogIndex(items,key){
  let indexes=catalogIndexes.get(items);
  if(!indexes){indexes=new Map();catalogIndexes.set(items,indexes);}
  if(!indexes.has(key)){
    const grouped=new Map();
    for(const item of items){
      const value=item[key];
      if(!grouped.has(value))grouped.set(value,[]);
      grouped.get(value).push(item);
    }
    indexes.set(key,grouped);
  }
  return indexes.get(key);
}
const at = (list,id) => catalogIndex(state[list],"id").get(id)?.[0];
const deletionCopy = {
  demos: ["faixas", "Os arquivos e todas as versões das faixas selecionadas serão apagados. Faixas com convites vinculados só podem ser apagadas depois dos convites."],
  versions: ["versões", "Os arquivos das versões selecionadas serão apagados. Cada faixa precisa manter pelo menos uma versão."],
  shares: ["convites", "Os links serão desativados. As cópias distribuídas, os eventos de acesso e a associação usada no rastreamento serão apagados."],
  playlists: ["playlists", "As playlists serão apagadas. As faixas continuam na biblioteca."],
  recipients: ["destinatários", "Destinatários com convites vinculados só podem ser apagados depois dos convites."],
  history: ["registros do Estúdio", "Os registros selecionados serão apagados do histórico local."],
  events: ["eventos de acesso", "Os eventos selecionados serão apagados. Os limites e as reproduções já contabilizadas continuam valendo."],
};
function deletionSelection(kind){
  if(!deleteSelections.has(kind))deleteSelections.set(kind,new Set());
  return deleteSelections.get(kind);
}
function deleteButton(kind,id){
  return '<button type="button" class="subtle secondary-delete" data-act="delete-item" data-kind="'+kind+'" data-id="'+e(id)+'">Excluir…</button>';
}
function rowMenu(title,actions){
  return '<details class="row-menu"><summary aria-label="Mais ações para '+e(title)+'">⋯</summary>'+
    '<div class="row-menu-items">'+actions+'</div></details>';
}
function deleteCheckbox(kind,id,title){
  return '<label class="demo-select"><input type="checkbox" data-delete-kind="'+kind+'" value="'+e(id)+
    '" aria-label="Selecionar '+e(title)+'" '+(deletionSelection(kind).has(String(id))?"checked":"")+'></label>';
}
function deleteControls(kind,id,title,actions=""){
  return deleteCheckbox(kind,id,title)+rowMenu(title,actions+deleteButton(kind,id));
}
function deletionIds(kind){
  if(kind==="demos"&&sub==="ativas")return selectedLibraryVersions().map(id=>at("versions",id).demo_id);
  return [...deletionSelection(kind)];
}
function deletionActions(kind,available=true){
  const n=deletionIds(kind).length;
  return selectionActions(kind,n,false,available);
}
function isSelecting(kind){
  if(kind==="versions")return selectingVersions;
  if(kind==="recipient-shares")return selectingRecipientShares;
  return selectionMode===kind;
}
function selectionActions(kind,n,share=false,available=true,allSelected=false){
  const selecting=isSelecting(kind);
  const toggle='<button type="button" class="subtle" data-act="toggle-selection" data-kind="'+kind+'" aria-pressed="'+selecting+'"'+
    (available||selecting?"":" disabled")+'>'+
    (selecting?"Concluir seleção":"Selecionar")+'</button>';
  if(!selecting)return toggle;
  return toggle+'<span role="status">'+(n===0?"Nenhum item selecionado":n+' '+(n===1?"item selecionado":"itens selecionados"))+'</span>'+
    '<button type="button" class="subtle" data-act="select-all" data-kind="'+kind+'"'+(!available?" disabled":"")+'>'+
    (allSelected?"Desmarcar tudo":"Selecionar tudo")+'</button>'+
    (n>1&&share?button("share-selection","Compartilhar playlist","","primary"):"")+
    (n?'<button type="button" class="subtle" data-act="delete-selected" data-kind="'+kind+'">Excluir seleção…</button>':"");
}
function deletionBar(kind,available=true){
  return '<div class="library-selection'+(isSelecting(kind)?' selection-active':'')+'" data-delete-bar="'+kind+'">'+deletionActions(kind,available)+'</div>';
}
function selectionContext(bar){
  const library=bar.id==="library-selection";
  const kind=library?"demos":bar.dataset.deleteBar;
  const scope=modal.contains(bar)?modal:root;
  const selector=library?"[data-library-version]":'[data-delete-kind="'+kind+'"]';
  const controls=[...scope.querySelectorAll(selector)].filter(control=>!control.disabled&&!control.closest("[hidden]"));
  let eligible=controls.map(control=>control.value);
  if(scope===root){
    if(kind==="shares"||kind==="recipients")eligible=state[kind].map(item=>item.id);
    else if(kind==="demos"||kind==="playlists"){
      const items=filteredLibrary();
      eligible=library?items.map(item=>primaryVersion(item)?.id).filter(Boolean):items.map(item=>item.id);
    }
  }
  return {kind,library,controls,eligible,selected:library?librarySelection:deletionSelection(kind)};
}
function refreshSelectionBar(bar){
  const {kind,library,controls,eligible,selected}=selectionContext(bar);
  const available=new Set(eligible);
  for(const id of selected)if(!available.has(id))selected.delete(id);
  if(!available.has(selectionAnchors.get(kind)))selectionAnchors.delete(kind);
  controls.forEach(control=>{control.checked=selected.has(control.value);});
  bar.innerHTML=selectionActions(kind,selected.size,library,!!eligible.length,
    !!eligible.length&&selected.size===eligible.length);
}
function refreshSelectionBars(scope){
  scope.querySelectorAll(".library-selection").forEach(refreshSelectionBar);
}
function selectionBarFor(control){
  const scope=modal.contains(control)?modal:root;
  return control.hasAttribute("data-library-version")?scope.querySelector("#library-selection"):
    scope.querySelector('[data-delete-bar="'+control.dataset.deleteKind+'"]');
}
function selectCheckbox(control,checked,range){
  const bar=selectionBarFor(control);
  if(!bar)return;
  const {kind,eligible,selected}=selectionContext(bar);
  if(!isSelecting(kind))return;
  const end=eligible.indexOf(control.value);
  if(end===-1)return;
  const anchor=range?eligible.indexOf(selectionAnchors.get(kind)):-1;
  const start=anchor===-1?end:anchor;
  const step=start<=end?1:-1;
  for(let i=start;i!==end+step;i+=step){
    if(checked)selected.add(eligible[i]);
    else selected.delete(eligible[i]);
  }
  if(anchor===-1)selectionAnchors.set(kind,control.value);
  refreshSelectionBar(bar);
}
function toggleAllSelection(trigger){
  const bar=trigger.closest(".library-selection");
  const {kind,eligible,selected}=selectionContext(bar);
  if(!eligible.length||!isSelecting(kind))return;
  const clear=eligible.every(id=>selected.has(id));
  if(clear)selected.clear();
  else eligible.forEach(id=>selected.add(id));
  selectionAnchors.delete(kind);
  refreshSelectionBar(bar);
  bar.querySelector('[data-act="select-all"]').focus({preventScroll:true});
}
function toggleSelection(trigger){
  const bar=trigger.closest(".library-selection");
  const {kind,controls,selected}=selectionContext(bar);
  const leaving=isSelecting(kind);
  if(!leaving&&!controls.length)return;
  if(kind==="versions")selectingVersions=!leaving;
  else if(kind==="recipient-shares")selectingRecipientShares=!leaving;
  else selectionMode=leaving?"":kind;
  if(leaving){
    selected.clear();
    selectionAnchors.delete(kind);
  }
  bar.classList.toggle("selection-active",!leaving);
  refreshSelectionBar(bar);
  bar.querySelector('[data-act="toggle-selection"]').focus();
}
function resetSelectionMode(){
  selectionMode="";
  selectingVersions=false;
  selectingRecipientShares=false;
  librarySelection.clear();
  deleteSelections.clear();
  selectionAnchors.clear();
}
function confirmDeletion(kind,ids){
  const resourceKind=kind==="recipient-shares"?"shares":kind;
  if(!ids.length||!Object.hasOwn(deletionCopy,resourceKind)||deleteDialog.open)return;
  const [label,detail]=deletionCopy[resourceKind];
  pendingDeletion={kind:resourceKind,selectionKind:kind,ids,shareId:selectedHistory,busy:false};
  deleteDialog.innerHTML=modalFrame("delete-title","Excluir "+label+"?",'<p>'+e(detail)+'</p>'+
    '<p>'+ids.length+' '+(ids.length===1?"item selecionado.":"itens selecionados.")+'</p>'+
    '<p role="alert" class="error"></p><p role="status" class="busy"></p>',
    button("delete-cancel","Cancelar","","subtle")+button("delete-execute","Confirmar exclusão","","danger"));
  deleteDialog.showModal();
  deleteDialog.querySelector('[data-act="delete-cancel"]').focus();
}
deleteDialog.addEventListener("cancel",event=>{if(pendingDeletion?.busy)event.preventDefault();});
deleteDialog.addEventListener("close",()=>{if(!deleteDialog.open)pendingDeletion=null;});

async function executeDeletion(){
  const operation=pendingDeletion;
  if(!operation||operation.busy)return;
  const {kind,selectionKind,shareId}=operation;
  const removed=new Set();
  const errors=new Set();
  const action=deleteDialog.querySelector('[data-act="delete-execute"]');
  const cancel=deleteDialog.querySelector('[data-act="delete-cancel"]');
  const alert=deleteDialog.querySelector(".error");
  const progress=deleteDialog.querySelector(".busy");
  const currentDemo=activeDemoId, currentVersion=versionPicker.value;
  const detailDemo=kind==="versions"?at("versions",operation.ids[0])?.demo_id:null;
  const detailRecipient=selectionKind==="recipient-shares"?at("shares",operation.ids[0])?.recipient_id:null;
  alert.textContent="";
  action.disabled=cancel.disabled=operation.busy=true;
  try{
    const size=kind==="shares"?1:100;
    for(let offset=0;offset<operation.ids.length;offset+=size){
      progress.textContent="Excluindo itens… "+offset+" de "+operation.ids.length;
      const result=await api("delete",{kind,shareId,ids:operation.ids.slice(offset,offset+size)});
      result.deleted.forEach(id=>removed.add(id));
      Object.values(result.failed).forEach(message=>errors.add(message));
    }
  }catch(error){errors.add(error.message);}
  operation.ids=operation.ids.filter(id=>!removed.has(id));
  if((kind==="demos"&&removed.has(currentDemo))||(kind==="versions"&&removed.has(currentVersion)))stopPreview();
  removed.forEach(id=>deletionSelection(kind).delete(id));
  if(selectionKind!==kind)removed.forEach(id=>deletionSelection(selectionKind).delete(id));
  if(kind==="demos"){
    for(const id of librarySelection)if(removed.has(at("versions",id)?.demo_id))librarySelection.delete(id);
  }
  if(kind==="shares"&&removed.has(selectedHistory)){
    selectHistory("");
  }
  if(kind==="events"&&remoteHistory&&shareId===selectedHistory){
    historyRequest=null;
    remoteHistory.events=remoteHistory.events.filter(event=>!removed.has(String(event.id)));
  }
  if(kind==="shares"||kind==="events")report=null;
  try{
    if(deletionSections[kind])await refresh(deletionSections[kind]);
    else draw();
    if(kind==="events"&&removed.size&&shareId===selectedHistory)await loadHistory();
    if(modal.open&&removed.size){
      if(detailDemo&&at("demos",detailDemo))demoDetail(detailDemo,false);
      else if(detailRecipient&&at("recipients",detailRecipient))recipientDetail(detailRecipient,false);
      else modal.close();
    }
  }catch(error){errors.add(error.message);}
  operation.busy=false;
  cancel.disabled=false;
  progress.textContent="";
  if(errors.size){
    action.disabled=!operation.ids.length;
    alert.textContent=(removed.size?removed.size+" excluído(s). ":"")+[...errors].join(" ");
    return;
  }
  deleteDialog.close();
  if(removed.size)toast(removed.size===1?"Item excluído.":removed.size+" itens excluídos.");
}
const versions = id => catalogIndex(state.versions,"demo_id").get(id)||[];

async function api(path,data,headers={},file=null){
  const config = {method:data!==undefined||file?"POST":"GET",cache:"no-store",credentials:"same-origin",
    headers:{"X-Studio-CSRF":csrf,...headers}};
  if(accessAuth)config.headers["X-Requested-With"]="XMLHttpRequest";
  if(file){config.body=file;config.headers["Content-Type"]="application/octet-stream";}
  else if(data!==undefined){config.body=JSON.stringify(data);config.headers["Content-Type"]="application/json";}
  const res = await fetch("/api/"+path,config);
  if(accessAuth && res.status===401)location.reload();
  const value = await res.json().catch(error=>{
    if(!accessAuth || res.ok)throw error;
    return {};
  });
  if(!res.ok){
    if(!accessAuth && res.status===401 && path!=="login") {state=null;csrf="";if(modal.open)modal.close();login();}
    throw new Error(value.error || "Falha ao concluir a operação.");
  }
  return value;
}
function toast(message){
  notice.textContent=message;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>notice.textContent="",7000);
}
function modalFrame(id,title,content,actions="",closable=false){
  return '<header class="topline modal-header"><h2 id="'+id+'" tabindex="-1">'+e(title)+'</h2>'+
    (closable?button("close","×","","icon"):"")+'</header>'+
    '<div class="modal-content">'+content+'</div>'+(actions?'<div class="modal-footer actions">'+actions+'</div>':"");
}
function dialog(title,content,actions=""){
  modal.innerHTML=modalFrame("dialog-title",title,content,actions,true);
  enhanceSelects(modal);
  refreshSelectionBars(modal);
  modal.querySelector('[data-act="close"]').setAttribute("aria-label","Fechar");
  if(!modal.open)modal.showModal();
}
const policies='<nav class="studio-policies" aria-label="Privacidade e termos">'+
  '<a href="/privacidade" target="_blank" rel="noopener">Privacidade</a><a href="/cookies" target="_blank" rel="noopener">Cookies</a>'+
  '<a href="/termos" target="_blank" rel="noopener">Termos</a></nav>';
function login(){
  stopPreview();
  if(drawer.open)drawer.close();
  root.innerHTML='<main class="login"><div class="login-art">'+brand+'</div><section class="login-box"><div class="eyebrow">Estúdio local</div><h1>Entrar no estúdio</h1><p>Use a credencial de <code>admin-login.txt</code> na pasta privada do OpenWaves.</p>'+
    forms("login",textInput("Credencial do estúdio","password","","type=password required autocomplete=current-password autofocus")+
      '<label class="check"><input type="checkbox" name="remember" checked> Manter conectado por 30 dias</label>',"Entrar")+policies+'</section></main>';
}
async function refresh(sections){
  const sequence=++refreshSequence;
  const headers={"X-Studio-Catalog":"summary"};
  const requested=state&&sections?new Set(sections):null;
  if(requested)headers["X-Studio-Sections"]=sections.join(",");
  const value=await api("state",undefined,headers);
  if(!state&&requested)return;
  state ||= {};
  for(const [key,section] of Object.entries(value)){
    if(key!=="csrf"&&requested&&!requested.has(key))continue;
    if((sectionSequence.get(key)||0)>sequence)continue;
    state[key]=section;
    sectionSequence.set(key,sequence);
  }
  csrf=state.csrf;
  draw();
}
function navigateTo(index, focus=true){
  if(panel!==index)resetSelectionMode();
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
  resetSelectionMode();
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
    '<div class="workspace"><img src="/sunse7-icon.svg" alt=""><div><strong>'+e(state.settings.brand)+'</strong></div></div>'+
    '<nav aria-label="Painel">'+group("Biblioteca",[0,1,2])+group("Administração",[3,4,5])+'</nav>'+
    '<div class="sidefoot"><button type="button" data-act="policies" aria-haspopup="dialog"><span>Privacidade e termos</span><span aria-hidden="true">›</span></button>'+button("logout","Sair do estúdio")+'</div>';
}
function draw(){
  const content=[library,shares,recipients,accessHistoryView,forensics,settings][panel]();
  root.innerHTML='<div class="layout"><aside class="sidebar">'+navigation()+'</aside>'+
    '<main><header class="top"><button class="menu-trigger" data-act="show-menu" aria-controls="navigation" aria-haspopup="dialog"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 6h18M3 12h18M3 18h18"/></svg>Menu</button><span class="crumb">Estúdio <span aria-hidden="true">/</span> <b>'+panels[panel]+'</b></span></header><section class="page">'+content+'</section></main></div>';
  enhanceSelects(root);
  refreshSelectionBars(root);
}
function listPage(key,items,action="list-page"){
  const pages=Math.max(1,Math.ceil(items.length/listPageSize));
  const page=Math.max(0,Math.min(listPages.get(key)||0,pages-1));
  listPages.set(key,page);
  const start=page*listPageSize;
  const controls=pages>1?'<nav class="list-pages" aria-label="Paginação">'+
    '<button type="button" class="subtle" data-act="'+action+'" data-id="-1" '+(!page?"disabled":"")+'>Anterior</button>'+
    '<span>Página '+(page+1)+' de '+pages+'</span>'+
    '<button type="button" class="subtle" data-act="'+action+'" data-id="1" '+(page+1===pages?"disabled":"")+'>Próxima</button></nav>':"";
  return {items:items.slice(start,start+listPageSize),start,controls};
}
function filteredLibrary(){
  const query=filter.trim().toLocaleLowerCase();
  if(sub==="playlists")return state.playlists.filter(p=>p.title.toLocaleLowerCase().includes(query));
  return state.demos.filter(d=>!!d.archived===(sub==="arquivadas") && d.title.toLocaleLowerCase().includes(query));
}
function trackActions(track,version,includeVersions=true){
  return button("edit-track","Editar faixa",track.id)+
    (includeVersions?button("detail","Versões e detalhes",track.id):"")+
    (version&&!track.archived?button("share-track","Compartilhar",version.id):"")+
    (version?button("marked-copy-new","Gerar cópia rastreável",track.id):"")+
    button("artwork","Capa da faixa","track/"+track.id)+
    button("archive",track.archived?"Restaurar faixa":"Arquivar faixa",track.id)+deleteButton("demos",track.id);
}
function playlistActions(playlist){
  return button("edit-playlist","Editar playlist",playlist.id)+button("artwork","Capa da playlist","playlist/"+playlist.id)+
    (playlistVersions(playlist.id).length?button("share-playlist","Compartilhar",playlist.id):"");
}
function libraryRows(){
  const list=filteredLibrary();
  if(sub==="playlists"){
    const page=listPage(sub,list);
    return page.items.length?page.items.map(p=>{
      const count=playlistItems(p.id).length;
      return row(p.title,count+(count===1?" faixa":" faixas"),deleteControls("playlists",p.id,p.title,playlistActions(p)),0,["playlist-detail",p.id]);
    }).join("")+page.controls:empty(0,filter.trim()?"Nenhum resultado":"Nenhuma playlist",filter.trim()?"Tente buscar por outro título.":"Agrupe faixas para compartilhá-las na sequência escolhida.");
  }
  if(!list.length){
    return empty(0,filter?"Nenhum resultado":sub==="ativas"?"Sua biblioteca está vazia":"Nenhuma faixa arquivada",filter?"Tente buscar por outro título.":sub==="ativas"?"Importe uma faixa para criar sua primeira versão.":"As faixas arquivadas aparecem aqui.");
  }
  const head='<div class="demo-table-head" aria-hidden="true"><span>#</span><span>Título</span><span>Versão principal</span><span class="col-dur">Duração</span><span class="col-act">Ações</span></div>';
  const page=listPage(sub,list);
  return head+page.items.map((d,idx)=>{
    const vs=versions(d.id),v=primaryVersion(d,vs);
    if(!v)return row(d.title,"Nenhuma versão",rowMenu(d.title,(d.archived?"":button("import","Adicionar versão",d.id))+trackActions(d,null)),0,["detail",d.id]);
    const num=String(page.start+idx+1).padStart(2,"0");
    const countLabel=vs.length===1?"1 versão":vs.length+" versões";
    const meta=d.description?countLabel+" · "+d.description:countLabel;
    const playing=activeDemoId===d.id;
    return '<div class="demo-row'+(playing?' is-playing':'')+'" data-demo-id="'+e(d.id)+'"><div class="demo-index-cell"><span class="demo-num" aria-hidden="true">'+num+'</span><button type="button" class="play-demo" data-act="listen" data-id="'+e(v.id)+'" aria-label="Ouvir '+e(d.title)+'">'+playIcon+'</button></div><div class="demo-title-col">'+
      button("listen",d.title,v.id,"track-title")+'<div class="demo-meta-sub">'+e(meta)+'</div></div><div class="demo-version-col">'+
      (vs.length>1?'<button type="button" class="primary-version-trigger" data-act="pick-primary" data-id="'+e(d.id)+'" aria-label="Escolher versão principal de '+e(d.title)+', atual '+e(v.label)+'"><span>'+e(v.label)+'</span><span aria-hidden="true">⌄</span></button>':e(v.label))+
      '</div><div class="demo-dur-col">'+duration(v.duration)+'</div><div class="actions">'+
      (d.archived?deleteCheckbox("demos",d.id,d.title):'<label class="demo-select"><input type="checkbox" data-library-version value="'+e(v.id)+'" aria-label="Selecionar '+e(d.title)+' para a playlist" '+(librarySelection.has(v.id)?"checked":"")+'></label>')+
      rowMenu(d.title,trackActions(d,v))+'</div></div>';
  }).join("")+page.controls;
}
function library(){
  const tabs=[["ativas","Ativas",state.demos.filter(d=>!d.archived).length],["arquivadas","Arquivadas",state.demos.filter(d=>d.archived).length],["playlists","Playlists",state.playlists.length]];
  return heading("Organize gravações inéditas, compare mixes no player e emita convites individuais.",sub==="playlists"?button("edit-playlist","+ Nova playlist","","primary"):button("import","+ Importar faixa","","primary"))+
    '<div class="toolbar"><div class="tabs">'+tabs.map(([id,label,n])=>'<button data-act="sub" data-id="'+id+'" class="'+(id===sub?"active":"")+'">'+label+' <span class="count">'+String(n).padStart(2,"0")+'</span></button>').join("")+'</div><input id="search" type="search" aria-label="Buscar por título" placeholder="Buscar por título" value="'+e(filter)+'"></div>'+
    (sub==="ativas"?'<div id="library-selection" class="library-selection'+(selectionMode==="demos"?' selection-active':'')+'">'+librarySelectionActions()+'</div>':
      sub==="playlists"?deletionBar("playlists",state.playlists.length>0):deletionBar("demos",state.demos.some(d=>d.archived)))+
    '<div id="library-rows">'+libraryRows()+'</div>';
}
function selectedLibraryVersions(){
  return [...librarySelection].filter(id=>{
    const version=at("versions",id);
    return version && !at("demos",version.demo_id)?.archived;
  });
}
function librarySelectionActions(){
  const count=selectedLibraryVersions().length;
  return selectionActions("demos",count,true,state.demos.some(d=>!d.archived&&versions(d.id).length));
}
function shares(){
  const page=listPage("shares",state.shares);
  return heading("Abra um convite para ver as faixas e as condições de acesso.",button("new-share","+ Criar convite","","primary"))+
    deletionBar("shares",state.shares.length>0)+page.items.map(s=>shareRow(s)).join("")+page.controls+
    (state.shares.length?"":empty(1,"Nenhum compartilhamento","Escolha um destinatário e as versões que ele poderá ouvir."));
}
function shareTitle(share,ids){
  const version=ids.length?at("versions",ids[0]):null;
  const title=version?at("demos",version.demo_id)?.title||version.label:"Convite para "+share.recipient;
  return ids.length>1?title+" + "+(ids.length-1):title;
}
function inviteActions(s){
  return (s.status==="active"?button("open-invite","Abrir convite",s.id)+button("link","Recuperar link e códigos",s.id):"")+
    (s.status!=="draft"?button("manage-history","Ver atividade",s.id):"")+
    (s.status==="active"||s.status==="draft"?button("confirm-revoke","Revogar acesso…",s.id,"subtle secondary-delete"):"");
}
function shareRow(s,kind="shares"){
  const title=shareTitle(s,savedShareSummary(s).trackIds);
  return row(title,[s.recipient,statusName(s.status),modeName(s.mode),dt(s.expires_at)].join(" · "),
    deleteControls(kind,s.id,title,inviteActions(s)),1,["share-detail",s.id]);
}
function recipients(){
  const page=listPage("recipients",state.recipients);
  return heading("Pessoas autorizadas a receber suas gravações.",button("new-recipient","+ Adicionar destinatário","","primary"))+
    deletionBar("recipients",state.recipients.length>0)+(page.items.map(r=>row(r.name,r.email||"Sem e-mail",deleteControls("recipients",r.id,r.name,button("edit-recipient","Editar destinatário",r.id)),2,["recipient-detail",r.id])).join("")||empty(2,"Nenhum destinatário","Cadastre uma identificação manual ou um nome e e-mail."))+page.controls;
}
function recipientDetail(id,updateRoute=true){
  const recipient=at("recipients",id);
  if(updateRoute){
    selectingRecipientShares=false;
    deletionSelection("recipient-shares").clear();
    selectionAnchors.delete("recipient-shares");
    window.history.pushState(null,"","#destinatarios/"+encodeURIComponent(id));
  }
  const shares=state.shares.filter(share=>share.recipient_id===id);
  dialog(recipient.name,'<nav class="detail-crumb" aria-label="Localização"><ol><li>Biblioteca</li><li><a href="#destinatarios" data-act="close">Destinatários</a></li><li aria-current="page">'+e(recipient.name)+'</li></ol></nav>'+
    facts([["E-mail",recipient.email||"Sem e-mail cadastrado"],["Convites",shares.length]])+
    '<section class="tool"><h3>Convites da pessoa</h3>'+deletionBar("recipient-shares",shares.length>0)+
    (shares.map(share=>shareRow(share,"recipient-shares")).join("")||
      '<p>Nenhum convite foi criado para esta pessoa.</p>')+'</section>',
    button("edit-recipient","Editar destinatário",id,"primary")+deleteButton("recipients",id));
}
const auditDates=new Intl.DateTimeFormat("pt-BR",{dateStyle:"short",timeStyle:"medium"});
const countryNames=new Intl.DisplayNames(["pt-BR"],{type:"region",fallback:"none"});
const auditLabels={access:"Convite aberto",session_opened:"Sessão iniciada",session_closed:"Sessão encerrada",
  play:"Reprodução autorizada",replay:"Nova reprodução autorizada",play_click:"Clique em reproduzir",
  pause_click:"Clique em pausar",listening:"Escuta registrada",suspicious_activity:"Sinal de atenção"};
const auditGroups={access:"Acesso",session_opened:"Acesso",session_closed:"Acesso",suspicious_activity:"Segurança"};
const accessMethods={link:"Link",invite_code:"Código do convite"};
const loginMethods={fixed:"Código fixo",otp:"Código por e-mail",google:"Conta Google",link:"Acesso direto"};
const auditReasons={repeated_invalid_credentials:"Várias tentativas de acesso inválidas",session_limit:"Limite de sessões atingido",
  rate_limit:"Limite de tentativas atingido",invalid_invite_codes:"Várias tentativas de código inválidas"};
function auditDate(value){
  const date=new Date(value);
  return value&&Number.isFinite(date.getTime())?auditDates.format(date):"";
}
function listeningTime(seconds){
  const total=Math.max(0,Math.floor(Number(seconds)||0));
  const hours=Math.floor(total/3600), minutes=Math.floor(total%3600/60), rest=total%60;
  return [hours?hours+" h":"",minutes?minutes+" min":"",rest||!total?rest+" s":""].filter(Boolean).join(" ");
}
function remoteRows(events,editable=false){
  return events.map(event=>{
    const label=auditLabels[event.kind]||"Evento de acesso";
    const version=event.trackId&&at("versions",event.trackId);
    const track=version&&at("demos",version.demo_id);
    const time=auditDate(event.at), until=auditDate(event.expiresAt);
    const context=[auditGroups[event.kind]||"Reprodução",time,track?.title,version?.label,accessMethods[event.accessMethod],loginMethods[event.loginMethod],
      event.reason&&(auditReasons[event.reason]||"Acesso bloqueado"),
      event.listenedSeconds>0?listeningTime(event.listenedSeconds)+" de escuta":"",until?"Válido até "+until:""].filter(Boolean);
    const country=/^[A-Z]{2}$/.test(event.country||"")?countryNames.of(event.country):null;
    const location=[event.region,country].filter(Boolean).join(", ");
    const network=(event.ip||location)?'<details class="audit-network"><summary>Dados da conexão</summary>'+
      facts([...(event.ip?[["IP",event.ip]]:[]),...(location?[["Localização aproximada",location]]:[])])+'</details>':"";
    const removal=editable?deleteControls("events",event.id,label+" de "+time):"";
    return row(label,context.join(" · "),network+removal);
  }).join("")||'<p class="soft">Nenhum evento registrado.</p>';
}
function auditOverview(invite,summary){
  if(!invite||!summary)return "";
  const expiry=auditDate(invite.expires_at);
  const expires=expiry?(new Date(invite.expires_at).getTime()<=Date.now()?"Expirado em ":"Até ")+expiry:"Sem expiração";
  const metrics=[["Aberturas pelo link",summary.linkAccesses],["Aberturas por código",summary.inviteCodeAccesses],
    ["Sessões iniciadas",summary.sessions],["Reproduções autorizadas",(summary.plays||0)+(summary.replays||0)],
    ["Cliques em reproduzir",summary.playClicks],["Cliques em pausar",summary.pauseClicks],
    ["Tempo reportado pelo player",listeningTime(summary.listenedSeconds)],["Sinais de atenção",summary.suspiciousEvents]];
  return '<section class="audit-overview" aria-labelledby="audit-overview-heading"><div class="audit-overview-head"><div>'+
    '<h2 id="audit-overview-heading">Atividade do convite</h2><p>'+e(expires)+' · Horário local</p></div>'+
    button("retry-history","Atualizar")+'</div><dl class="audit-stats">'+metrics.map(([label,value])=>
      '<div><dt>'+e(label)+'</dt><dd>'+e(value??0)+'</dd></div>').join("")+'</dl></section>';
}
function accessHistoryView(){
  return heading("Acompanhe entradas no Studio, convites e reproduções.")+
    '<label>Origem<select id="history-share">'+option("","Atividade do Studio",!selectedHistory)+state.shares.filter(s=>s.status!=="draft").map(s=>option(s.id,shareTitle(s,savedShareSummary(s).trackIds)+" · "+s.recipient+" · "+dt(s.created),s.id===selectedHistory)).join("")+'</select></label>'+
    '<div id="history-results" class="audit">'+historyResults()+'</div>';
}
function studioHistoryContext(entry){
  const version=entry.resource&&at("versions",entry.resource);
  const track=at("demos",version?.demo_id||entry.resource);
  const contact=at("recipients",entry.resource);
  const playlist=at("playlists",entry.resource);
  const invite=at("shares",entry.resource);
  const subject=track?.title||contact?.name||playlist?.title||
    (invite?shareTitle(invite,savedShareSummary(invite).trackIds):"");
  const category=track||version||playlist?"Biblioteca":contact?"Destinatários":invite?"Compartilhamentos":"Estúdio";
  return [category,subject,version?.label,auditDate(entry.created)].filter(Boolean).join(" · ");
}
function historyResults(){
  if(!selectedHistory)return deletionBar("history",state.history.length>0)+(state.history.map(h=>
    row(h.action,studioHistoryContext(h),deleteControls("history",h.id,h.action+" de "+auditDate(h.created)))
  ).join("")||empty(3,"Histórico vazio","As operações do estúdio aparecem aqui."));
  const error=historyError?'<p class="error" role="alert" tabindex="-1">'+e(historyError)+'</p>':"";
  return auditOverview(at("shares",selectedHistory),remoteHistory?.summary)+deletionBar("events",!!remoteHistory?.events.length)+
    (remoteHistory?remoteRows(remoteHistory.events,true):historyError?"":'<p class="soft" role="status">Consultando distribuição…</p>')+error+
    (remoteHistory?.nextBefore?button("more-history","Eventos anteriores"):historyError&&!remoteHistory?button("retry-history","Tentar novamente"):"");
}
function forensics(){
  let out=heading("Identifique convites e cópias rastreáveis a partir de uma gravação.",button("marked-copy-list","Cópias rastreáveis"))+
    forms("investigate",fileInput+'<label class="check"><input type="checkbox" name="speed"> Verificar alterações de velocidade</label><small>Ative esta opção se a gravação parecer acelerada ou mais lenta. A análise pode demorar mais.</small>',"Analisar arquivo");
  if(!report)return out;
  const labels={match:"Correspondência válida",no_mark:"Nenhuma marca detectada",inconclusive:"Resultado inconclusivo"};
  out+='<section class="section report"><h2>'+labels[report.status]+'</h2>'+facts([["Marcas detectadas",report.candidates.length]]);
  if(report.status==="inconclusive")out+='<p class="soft">O detector não conseguiu associar o sinal com segurança. Se possível, analise um trecho mais longo ou confira alterações de velocidade.</p>';
  for(const m of report.matches){
    const recording=["Gravação",m.title+" · "+m.label];
    out+=m.destination?facts([recording,["Destino da cópia",m.destination],["Criação",dt(m.created)]])
      :facts([recording,["Destinatário",m.recipient],["Modalidade",modeName(m.mode)],["Criação",dt(m.created)]])+
        '<details><summary>Histórico de acesso</summary>'+button("manage-history","Gerenciar no histórico",m.share_id)+
        (m.events?remoteRows(m.events):'<p class="soft">Distribuição indisponível.</p>')+'</details>';
  }
  return out+'<p class="soft">A correspondência identifica a cópia emitida. A autoria do vazamento exige outras evidências.</p></section>';
}
function settings(){
  return heading("Personalize o estúdio e mantenha uma cópia privada dos seus dados.")+
    forms("settings",textInput("Nome da banda no estúdio","brand",state.settings.brand,"required maxlength=80")+textInput("Retenção do histórico local (dias)","retention",state.settings.retention,"required type=number min=1 max=365"),"Salvar alterações")+
    '<div class="section tool"><h2>Imagens</h2><div class="actions">'+
    button("artwork","Imagem do login","login")+button("artwork","Imagem do convite","room")+'</div></div>'+
    '<div class="section tool"><h2>Distribuição</h2><p>Consulte o armazenamento e as operações contabilizadas pelo Worker.</p>'+button("usage","Consultar uso")+'<div id="usage"></div></div>'+
    '<div class="tool"><h2>Backup e recuperação</h2><p>O backup reúne a biblioteca, os originais, os registros de marcação e as chaves. Ele será salvo no armazenamento privado do estúdio. A recuperação é feita pelo terminal com o estúdio parado.</p>'+button("backup","Criar backup")+'<div id="backup-result" role="status"></div></div>'+
    '<div class="tool"><a href="/design-system" rel="noopener" target="_blank">Componentes do Studio ↗</a></div>';
}

function hasArtwork(path){
  const [kind,id=""]=path.split("/");
  return state.artwork?.some(item=>item.kind===kind&&item.id===id);
}
function artworkPath(path){
  return "/api/artwork/"+path;
}
function showArtwork(path){
  const kind=path.split("/")[0];
  const title={login:"Imagem do login",room:"Imagem do convite",track:"Capa da faixa",playlist:"Capa da playlist"}[kind];
  const current=hasArtwork(path);
  const preview=current?'<img class="artwork-preview" src="'+e(artworkPath(path))+'" alt="Imagem atual">':"";
  dialog(title,preview+forms("artwork",imageInput,"Salvar imagem",'data-artwork="'+e(path)+'"'),
    current?button("remove-artwork","Remover imagem",path):"");
}
function syncPreviewArtwork(){
  const path="track/"+activeDemoId;
  const source=activeDemoId&&hasArtwork(path)?artworkPath(path):"/sunse7-icon.svg";
  const thumbnail=listen.querySelector(".track-caption img");
  if(thumbnail.getAttribute("src")!==source)thumbnail.setAttribute("src",source);
}
async function updateArtwork(path,file=null){
  const editor=modal.querySelector("[data-form=artwork]");
  await api("artwork/"+path,file?undefined:{remove:true},{},file);
  await refresh(["artwork"]);
  if(path==="track/"+activeDemoId){
    listen.querySelector(".track-caption img").removeAttribute("src");
    syncPreviewArtwork();
  }
  if(editor && modal.open && modal.contains(editor))showArtwork(path);
  toast(file?"Imagem salva.":"Imagem removida.");
}
function syncActiveDemo(){
  for(const row of document.querySelectorAll(".demo-row")){
    row.classList.toggle("is-playing",!!activeDemoId&&row.dataset.demoId===activeDemoId);
  }
}

function releaseMedia(media){
  media.pause();
  media.removeAttribute("src");
  media.load();
}
function cancelVersionSwitch(){
  switchRequest?.abort();
  switchRequest=null;
  listen.removeAttribute("aria-busy");
}
function stopPreview(){
  cancelVersionSwitch();
  activeDemoId=activeVersionId=standbyVersionId=comparisonId="";
  activeVersionDuration=0;
  syncActiveDemo();
  releaseMedia(audio);
  releaseMedia(standby);
  listen.hidden=true;
  versionPicker.replaceChildren();
  syncSelect(versionPicker);
  updateComparison();
  updatePreview();
  listen.dispatchEvent(new CustomEvent("studio-track",{detail:null}));
}
function preview(id,play=true){
  const version=at("versions",id);
  if(!version)return;
  if(play&&activeDemoId===version.demo_id&&activeVersionId){
    if(id!==activeVersionId)void switchVersion(version);
    else if(audio.paused)startPreview();
    return;
  }
  cancelVersionSwitch();
  releaseMedia(standby);
  standbyVersionId="";
  const demo=at("demos",version.demo_id);
  activeDemoId=demo.id;
  syncActiveDemo();
  syncPreviewArtwork();
  document.querySelector("#listen-title").textContent=demo.title;
  versionPicker.innerHTML=versions(demo.id).map(item=>option(item.id,item.label,item.id===id)).join("");
  listen.querySelector('[data-act="share-current"]').hidden=!!demo.archived;
  listen.hidden=false;
  audio.preload="metadata";
  audio.src=previewSource(id);
  selectPreview(version);
  comparisonId=versions(demo.id).find(item=>item.id!==id)?.id||"";
  updateComparison();
  if(play)startPreview();
}
function previewSource(id){
  return "/api/preview/"+encodeURIComponent(id);
}
function selectPreview(version){
  activeVersionId=version.id;
  activeVersionDuration=version.duration||0;
  versionPicker.value=version.id;
  syncSelect(versionPicker);
  updatePreview();
  listen.dispatchEvent(new CustomEvent("studio-track",{detail:{id:version.id,duration:version.duration,media:audio}}));
}
function prepareStandby(id){
  if(id===standbyVersionId&&!standby.error)return;
  standbyVersionId=id;
  standby.pause();
  standby.muted=true;
  standby.preload="auto";
  if(id){
    standby.src=previewSource(id);
    listen.dispatchEvent(new CustomEvent("studio-warm-track",{detail:id}));
  }else releaseMedia(standby);
}
function syncStandby(event){
  if(switchRequest||!standbyVersionId||standby.error||!Number.isFinite(standby.duration))return;
  const position=audio.currentTime;
  if(position>=standby.duration){
    standby.pause();
    return;
  }
  if(!standby.seeking&&(event?.type==="seeked"||Math.abs(standby.currentTime-position)>.06)){
    standby.currentTime=position;
  }
  if(audio.paused||audio.ended||audio.seeking||audio.readyState<3||audio.error)standby.pause();
  else if(standby.paused)void standby.play().catch(()=>{});
}
function waitForPreview(media,signal,ready){
  if(signal.aborted)return Promise.reject(signal.reason);
  if(media.error)return Promise.reject(new Error("Prévia indisponível."));
  if(ready())return Promise.resolve();
  return new Promise((resolve,reject)=>{
    const events=["loadedmetadata","canplay","seeked","playing","error"];
    const cleanup=()=>{
      events.forEach(name=>media.removeEventListener(name,check));
      signal.removeEventListener("abort",abort);
    };
    const abort=()=>{cleanup();reject(signal.reason);};
    const check=()=>{
      if(media.error){cleanup();reject(new Error("Prévia indisponível."));}
      else if(ready()){cleanup();resolve();}
    };
    events.forEach(name=>media.addEventListener(name,check));
    signal.addEventListener("abort",abort,{once:true});
  });
}
async function switchVersion(version){
  cancelVersionSwitch();
  // Keep the visible selection and sharing action on the audible version until commit.
  versionPicker.value=activeVersionId;
  syncSelect(versionPicker);
  if(version.id===activeVersionId){
    prepareStandby(comparisonId);
    syncStandby();
    return;
  }
  const request=new AbortController();
  const origin=audio;
  const target=standby;
  const signal=request.signal;
  switchRequest=request;
  const timeout=setTimeout(()=>request.abort(new Error("A outra versão demorou para carregar.")),12000);
  listen.setAttribute("aria-busy","true");
  prepareStandby(version.id);
  try{
    await waitForPreview(target,signal,()=>Number.isFinite(target.duration));
    const limit=Math.min(target.duration,version.duration||target.duration);
    const align=async()=>{
      if(origin.currentTime>=limit){
        throw new Error("Esta versão termina em "+duration(limit)+". Volte para um trecho anterior para comparar.");
      }
      const tolerance=origin.paused ? .001 : .045;
      if(Math.abs(target.currentTime-origin.currentTime)>tolerance)target.currentTime=origin.currentTime;
      await waitForPreview(target,signal,()=>!target.seeking&&target.readyState>=3);
    };
    await align();
    if(!origin.paused&&!origin.ended&&target.paused){
      void target.play().catch(error=>request.abort(error));
      await waitForPreview(target,signal,()=>!target.paused&&target.readyState>=3&&!target.seeking);
    }
    if(Math.abs(target.currentTime-origin.currentTime)>.045)await align();
    if(signal.aborted)return;
    if(origin.currentTime>=limit){
      throw new Error("Esta versão termina em "+duration(limit)+". Volte para um trecho anterior para comparar.");
    }
    const paused=origin.paused||origin.ended;
    const muted=origin.muted;
    target.volume=origin.volume;
    origin.muted=true;
    if(paused)target.pause();
    else if(target.paused){
      origin.muted=muted;
      throw new Error("A outra versão ainda não está pronta. Tente alternar novamente.");
    }
    target.muted=muted;
    origin.removeAttribute("data-preview-active");
    origin.setAttribute("aria-hidden","true");
    target.setAttribute("data-preview-active","");
    target.removeAttribute("aria-hidden");
    target.setAttribute("aria-label","Prévia da faixa");
    standbyVersionId=comparisonId=activeVersionId;
    audio=target;
    standby=origin;
    selectPreview(version);
    updateComparison();
  }catch(error){
    if(switchRequest!==request)return;
    toast(error.message||"Não foi possível alternar de versão.");
  }finally{
    clearTimeout(timeout);
    if(switchRequest===request){
      switchRequest=null;
      listen.removeAttribute("aria-busy");
      prepareStandby(comparisonId);
      syncStandby();
    }
  }
}
function updateComparison(){
  const comparison=comparisonId?at("versions",comparisonId):null;
  compareControl.hidden=!comparison;
  compareControl.title=comparison?"Alternar para "+comparison.label:"";
  compareControl.setAttribute("aria-label",compareControl.title||"Alternar versão A/B");
}
versionPicker.addEventListener("change",()=>{
  const version=at("versions",versionPicker.value);
  if(version)void switchVersion(version);
});
function startPreview(){
  const current=audio;
  current.play().catch(err=>{if(current===audio&&err.name!=="AbortError")toast("A prévia não iniciou. Tente novamente no player.");});
}
const compareControl=listen.querySelector("#preview-ab");
const playControl=listen.querySelector(".preview-play");
const muteControl=listen.querySelector("#preview-mute");
const volumeControl=listen.querySelector("#preview-volume");
function updatePreview(){
  const durationSeconds=Number.isFinite(audio.duration)?audio.duration:0;
  const displayDuration=durationSeconds||activeVersionDuration;
  playControl.setAttribute("aria-label",audio.paused?"Reproduzir":"Pausar");
  const glyph=audio.paused?"play":"pause";
  if(playControl.firstElementChild?.dataset.icon!==glyph)playControl.innerHTML=transportIcon(glyph);
  listen.querySelector("#preview-time").textContent=duration(audio.currentTime)+" / "+duration(displayDuration);
  const speaker=audio.muted||audio.volume===0?"muted":"volume";
  if(muteControl.firstElementChild?.dataset.icon!==speaker)muteControl.innerHTML=transportIcon(speaker);
  muteControl.setAttribute("aria-pressed",String(audio.muted));
  muteControl.setAttribute("aria-label",audio.muted?"Ativar som":"Silenciar");
  muteControl.title=audio.muted?"Ativar som":"Silenciar";
  volumeControl.value=audio.volume;
}
for(const media of [audio,standby]){
  for(const event of ["play","pause","ended","emptied","durationchange","loadedmetadata","timeupdate","volumechange","playing","waiting","seeking","seeked","canplay","error"]){
    media.addEventListener(event,change=>{
      if(media===audio){
        updatePreview();
        if(change.type==="loadedmetadata"&&comparisonId&&!standbyVersionId&&!switchRequest)prepareStandby(comparisonId);
        if(change.type==="seeking"&&switchRequest){
          cancelVersionSwitch();
          prepareStandby(comparisonId);
        }
        if(change.type!=="volumechange")syncStandby(change);
      }else if(change.type==="canplay")syncStandby();
    });
  }
}
compareControl.addEventListener("click",()=>{
  const version=at("versions",comparisonId);
  if(version)void switchVersion(version);
});
playControl.addEventListener("click",()=>audio.paused?startPreview():audio.pause());
muteControl.addEventListener("click",()=>{audio.muted=!audio.muted;});
volumeControl.addEventListener("input",()=>{audio.volume=Number(volumeControl.value);if(audio.volume)audio.muted=false;});
enhanceSelects(listen);

function primaryVersion(demo,list=versions(demo.id)){
  return list.find(version=>version.id===demo.primary_version_id)||list[0];
}
function versionBrowser(demo,picker=false,query=""){
  const versionsForDemo=versions(demo.id);
  const primary=primaryVersion(demo,versionsForDemo);
  const list=[...versionsForDemo].sort((left,right)=>Number(right.id===primary?.id)-Number(left.id===primary?.id));
  const controls='<div class="version-toolbar">'+
    (list.length>5?'<label>Buscar versão<input type="search" data-version-search value="'+e(query)+'" placeholder="Nome da versão"></label>':"")+
    (picker?"":deletionBar("versions",list.length>0))+'</div>';
  const currentText=primary?"Principal":"";
  return '<section class="version-browser" data-demo-id="'+e(demo.id)+'" data-version-view="'+(picker?"picker":"details")+'">'+controls+
    '<ul class="version-list">'+list.map(version=>{
      const current=version.id===primary?.id;
      const label='<div class="version-name"><strong>'+e(version.label)+'</strong>'+
        (current?'<span class="version-badge">'+currentText+'</span>':"")+
        '<span class="version-duration">'+duration(version.duration)+'</span></div>';
      const actions=picker?(!current?'<button type="button" class="subtle" data-act="set-primary" data-id="'+e(version.id)+
        '" aria-label="Usar '+e(version.label)+' como principal">Usar como principal</button>':""):
        button("listen","Ouvir",version.id,"subtle")+deleteControls("versions",version.id,version.label,
          (!current?button("set-primary","Tornar principal",version.id,"subtle"):"")+
          (!demo.archived?button("share-track","Compartilhar versão",version.id):""));
      const info=picker?"":'<details class="version-file" name="version-file"><summary>Informações do arquivo</summary>'+
        facts([["Importada em",dt(version.created)]])+button("copy-checksum","Copiar SHA-256",version.id)+
        '<p class="soft" role="status"></p></details>';
      return '<li data-version-label="'+e(version.label)+'" '+(!versionMatches(version.label,query)?"hidden":"")+
        '><div class="version-row">'+label+'<div class="actions">'+actions+'</div></div>'+info+'</li>';
    }).join("")+'</ul><p class="soft" data-version-empty '+(list.some(version=>versionMatches(version.label,query))?"hidden":"")+
    '>'+(list.length?"Nenhuma versão corresponde à busca.":"Nenhuma versão cadastrada.")+'</p></section>';
}
function versionMatches(label,query){
  return label.toLocaleLowerCase("pt-BR").includes(query.trim().toLocaleLowerCase("pt-BR"));
}
function demoDetail(id,updateRoute=true,query=""){
  const demo=at("demos",id);
  if(!demo)return;
  if(updateRoute)window.history.pushState(null,"","#demos/"+encodeURIComponent(id)+"/versoes");
  dialog(demo.title,(demo.description?'<p class="muted">'+e(demo.description)+'</p>':"")+
    '<h3 class="version-heading">Versões</h3>'+versionBrowser(demo,false,query),
    (!demo.archived?button("import","Nova versão",id,"primary"):"")+
    rowMenu(demo.title,trackActions(demo,primaryVersion(demo),false)));
}
function pickPrimary(id){
  const demo=at("demos",id);
  if(!demo||versions(id).length<2)return;
  dialog("Versão principal · "+demo.title,versionBrowser(demo,true));
}
async function selectPrincipal(versionId){
  const panel=modal.querySelector(".version-browser");
  const demo=panel&&at("demos",panel.dataset.demoId);
  const version=at("versions",versionId);
  if(!demo||!version||version.demo_id!==demo.id)return;
  const previous=primaryVersion(demo)?.id;
  const query=panel.querySelector("[data-version-search]")?.value||"";
  const scroll=modal.querySelector(".modal-content").scrollTop;
  const listButtons=panel.querySelectorAll('[data-act="set-primary"]');
  listButtons.forEach(control=>{control.disabled=true;});
  try{
    await api("primary-version",{demo:demo.id,version:version.id});
    const updated=at("demos",demo.id);
    if(!updated)return;
    updated.primary_version_id=version.id;
    if(librarySelection.delete(previous))librarySelection.add(version.id);
    draw();
    if(modal.open&&modal.contains(panel)){
      if(panel.dataset.versionView==="picker"){
        modal.close();
        root.querySelector('[data-act="pick-primary"][data-id="'+CSS.escape(demo.id)+'"]')?.focus({preventScroll:true});
      }else{
        demoDetail(demo.id,false,query);
        modal.querySelector(".modal-content").scrollTop=scroll;
        modal.querySelector("#dialog-title")?.focus({preventScroll:true});
      }
    }
    toast(version.label+" definida como versão principal.");
  }finally{
    listButtons.forEach(control=>{control.disabled=false;});
  }
}
function importForm(id,resume="",playlistId=""){
  const d=at("demos",id);
  dialog(d?"Nova versão · "+d.title:"Importar faixa",forms("import",fileInput+(d?'<input type="hidden" name="demo_id" value="'+e(id)+'">':textInput("Título","title","","required maxlength=180")+'<label>Descrição (opcional)<textarea name="description" maxlength="1500" rows="2"></textarea></label>')+
    textInput("Versão","label","v"+(d?versions(id).length+1:1),"required maxlength=80")+'<small>Use um nome curto para identificar a gravação ou o mix.</small>',
    resume?"Importar e continuar":"Importar",resume?'data-resume="'+e(resume)+'" data-playlist="'+e(playlistId)+'"':""));
}
function trackEditForm(id){
  const track=at("demos",id);
  dialog("Editar faixa",forms("track-edit",'<input type="hidden" name="id" value="'+e(id)+'">'+
    textInput("Título","title",track.title,"required maxlength=180")+
    '<label>Descrição (opcional)<textarea name="description" maxlength="1500" rows="4">'+e(track.description||"")+'</textarea></label>',"Salvar alterações"));
}
function markedCopyForm(trackId, preferredVersion){
  const tracks=trackId?[at("demos",trackId)].filter(Boolean):state.demos;
  const groups=tracks.map(track=>{
    const list=versions(track.id);
    const preferred=preferredVersion||primaryVersion(track,list)?.id;
    return list.length?'<optgroup label="'+e(track.title)+'">'+list.map(v=>
      option(v.id,track.title+" · "+v.label,!!trackId&&v.id===preferred)).join("")+'</optgroup>':"";
  }).join("");
  if(!groups){
    dialog("Gerar cópia rastreável",'<p>Importe o áudio que você quer marcar.</p>',button("marked-copy-import","Importar faixa","","primary"));
    return;
  }
  dialog("Gerar cópia rastreável",forms("marked-copies",
    '<input type="hidden" name="id" value="'+crypto.randomUUID()+'">'+
    '<label>Faixa e versão<select name="version" required>'+(!trackId?option("","Selecione uma versão",true):"")+groups+'</select></label>'+
    textInput("Destino","destination","","required maxlength=180 placeholder=\"SoundCloud ou nome do estúdio\"")+
    '<small>A cópia fica disponível em Rastreamento assim que a marca for validada.</small>',"Gerar cópia WAV"));
}
const markedCopyDownload = id => '<a class="button-link" href="/api/marked-copies/'+e(id)+'/download">Baixar WAV</a>';
async function markedCopyList(before){
  const page=await api("marked-copies"+(before?"/"+encodeURIComponent(before)+"/older":""));
  dialog("Cópias rastreáveis",
    page.items.length?page.items.map(item=>row(item.destination,item.title+" · "+item.label+" · "+dt(item.created),markedCopyDownload(item.id))).join("")+
      (page.next?button("marked-copy-list","Cópias anteriores",page.next):""):'<p>Nenhuma cópia rastreável registrada.</p>',
    (before?button("marked-copy-list","Mais recentes"):"")+
    button("marked-copy-import","Importar faixa")+
    (state.versions.length?button("marked-copy-new","Gerar cópia rastreável","","primary"):""));
}
function recipientForm(id){
  const recipient=id?at("recipients",id):null;
  dialog(recipient?"Editar destinatário":"Adicionar destinatário",forms(recipient?"recipient-edit":"recipient",
    (recipient?'<input type="hidden" name="id" value="'+e(id)+'">':"")+
    textInput("Nome ou identificação","name",recipient?.name||"","required maxlength=180")+
    textInput("E-mail (opcional)","email",recipient?.email||"","type=email maxlength=254")+
    (recipient?'<small>Convites já criados mantêm o nome e o e-mail originais.</small>':""),recipient?"Salvar alterações":"Adicionar"));
}
function playlistDetail(id){
  const playlist=at("playlists",id);
  const items=playlistItems(id).map(item=>at("demos",item.demo_id)).filter(Boolean);
  dialog(playlist.title,items.length?'<ol class="playlist-detail">'+items.map(track=>{
    const version=primaryVersion(track);
    return '<li>'+row(track.title,version?[version.label,duration(version.duration),track.archived?"Arquivada":""].filter(Boolean).join(" · "):"Sem versão",
      "",null,version?["listen",version.id]:null)+'</li>';
  }).join("")+'</ol>':'<p class="soft">Nenhuma faixa na playlist.</p>',rowMenu(playlist.title,playlistActions(playlist)+deleteButton("playlists",id)));
}
function playlistForm(id,importedDemo=""){
  const p=at("playlists",id), selected=state.playlistItems.filter(i=>i.playlist_id===id).map(i=>i.demo_id);
  if(importedDemo&&!selected.includes(importedDemo))selected.push(importedDemo);
  const ordered=[...selected,...state.demos.filter(d=>!d.archived&&!selected.includes(d.id)).map(d=>d.id)].map(i=>at("demos",i)).filter(Boolean);
  if(!ordered.length&&!p){
    dialog("Nova playlist",'<p>Importe uma faixa para incluir na playlist.</p><div class="actions">'+
      button("import-for-playlist","Importar faixa",id,"primary")+'</div>');
    return;
  }
  const boxes=ordered.map(d=>'<div class="topline"><label class="check"><input name="items" type="checkbox" value="'+e(d.id)+'" '+(selected.includes(d.id)?"checked":"")+'><span>'+e(d.title)+(d.archived?' <small>(arquivada)</small>':"")+'</span></label>'+button("move-up","Subir",d.id)+'</div>').join("");
  dialog(p?"Editar playlist":"Nova playlist",forms("playlist",'<input type="hidden" name="id" value="'+e(id)+'">'+textInput("Título","title",p?.title||"","required maxlength=180")+(boxes?'<fieldset><legend>Faixas em ordem de reprodução</legend><div class="choices">'+boxes+'</div></fieldset>':""),"Salvar playlist"));
}
const shareSteps = [["content","Conteúdo"],["recipient","Destinatário"],["access","Acesso"],["review","Revisão"]];
const shareMethods = {
  link: "Quem tiver o link ou o código do convite pode entrar.",
  code: "A pessoa abre o convite e confirma com um código fixo que você fornece.",
  email: "A confirmação exige um código temporário enviado ao e-mail autorizado.",
  google: "A pessoa entra com a conta Google vinculada ao e-mail autorizado."
};
const shareProcessing = "Preparando e publicando o áudio…";
let shareDraft = null;

function shareBreadcrumb(current){
  return '<nav aria-label="Localização do convite" class="share-breadcrumb"><ol><li>Administração</li><li>Convites</li><li aria-current="page">'+e(current)+'</li></ol></nav>';
}
function trackLabel(v){
  const demo=at("demos",v.demo_id);
  return demo?demo.title+" · "+v.label:v.label;
}
const playlistItems = id => catalogIndex(state.playlistItems,"playlist_id").get(id)||[];
function playlistVersions(id){
  return [...new Set(playlistItems(id)
    .map(item=>{
      const demo=at("demos",item.demo_id);
      return demo&&!demo.archived?primaryVersion(demo)?.id:null;
    }).filter(Boolean))];
}
function shareTrackList(ids,preview=false){
  return ids.length?'<ul class="share-track-list">'+ids.map(id=>{
    const label=trackLabel(at("versions",id));
    return '<li>'+(preview?'<button type="button" class="track-title" data-act="listen" data-id="'+e(id)+'">'+playIcon+'<span>'+e(label)+'</span></button>':e(label))+'</li>';
  }).join("")+'</ul>':"";
}
function shareSummary(draft){
  const recipient = at("recipients",draft.recipient);
  return {
    kind:draft.kind || "track", playlistTitle:draft.playlistTitle,
    recipient:recipient?.name, email:shareNeedsEmail(draft.mode)?recipient?.email:"",
    mode:draft.mode, maxPlays:draft.maxPlays, maxSessions:draft.maxSessions, sessionMinutes:draft.sessionMinutes,
    expiresAt:draft.expiresAt, allowSeek:draft.allowSeek, trackIds:draft.versions,
  };
}
function savedShareSummary(s){
  const trackIds=(state.shareTracks||[]).filter(item=>item.share_id===s.id && at("versions",item.version_id)).map(item=>item.version_id);
  return {
    kind:trackIds.length>1?"playlist":"track", trackIds,
    recipient:s.recipient, email:s.email, mode:s.mode, maxPlays:s.max_plays, maxSessions:s.max_sessions,
    sessionMinutes:s.session_minutes, expiresAt:s.expires_at, allowSeek:s.allow_seek,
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
  return textInput("Código fixo (opcional)","code",code,
    "type=password minlength=6 maxlength=64 autocomplete=new-password"+(locked?" readonly":""))+
    '<p class="share-hint">'+(locked?"A nova tentativa mantém a opção escolhida.":"Deixe em branco para gerar um código ou digite de 6 a 64 caracteres.")+'</p>';
}
function shareForm(selected=null, kind="", playlistTitle="", artworkPlaylist=""){
  const hasTracks=state.demos.some(d=>!d.archived && versions(d.id).length);
  if(!hasTracks){
    dialog("Criar convite",'<div class="share-detail">'+shareBreadcrumb("Novo convite")+
      '<p>Importe a faixa que você quer compartilhar.</p><div class="actions">'+button("import-for-share","Importar faixa","","primary")+'</div></div>');
    return;
  }
  if(selected && (!selected.length || selected.length>20)){
    toast(selected.length?"Selecione até 20 faixas.":"Selecione uma faixa para compartilhar.");
    return;
  }
  shareDraft={
    step:selected?1:0, firstStep:selected?1:0, kind, playlistTitle, artworkPlaylist, versions:selected||[], filter:"",
    recipient:state.recipients.length===1?state.recipients[0].id:"", adding:!state.recipients.length, name:"", email:"", recipientEmail:"",
    mode:"link", expiresAt:"", maxPlays:"", maxSessions:"1", sessionMinutes:"60", allowSeek:true,
    advanced:false, code:"", requestId:"", draftId:"", pending:false,
  };
  listPages.set("share-content",0);
  showShareStep();
}
function shareContent(draft){
  return '<div class="share-content-controls">'+textInput("Buscar versões","filter",draft.filter,'type=search placeholder="Título ou versão"')+
    '<p class="share-selection" data-share-count role="status"></p></div><fieldset class="share-fieldset"><legend class="share-sr">Versões disponíveis</legend>'+
    '<div data-share-results></div></fieldset>';
}
function shareVersionResults(draft){
  const query=draft.filter.trim().toLocaleLowerCase("pt-BR");
  const choices=state.demos.filter(d=>!d.archived).flatMap(d=>versions(d.id).flatMap(v=>{
    const title=d.title+" · "+v.label;
    return title.toLocaleLowerCase("pt-BR").includes(query)?[{demo:d,version:v,title}]:[];
  }));
  const page=listPage("share-content",choices,"share-page");
  return '<div class="share-versions">'+page.items.map(({demo,version,title})=>
    '<label class="check share-version" data-share-version><input type="radio" name="versions" aria-label="'+e(title)+'" value="'+e(version.id)+'" '+
    (draft.versions.includes(version.id)?"checked":"")+'><span><strong>'+e(demo.title)+'</strong><span>'+e(version.label)+'</span></span>'+
    '<small aria-hidden="true">'+duration(version.duration)+'</small></label>').join("")+'</div>'+page.controls+
    (choices.length?"":'<p class="share-hint">Nenhuma versão corresponde à busca.</p>');
}
function shareRecipient(draft){
  const existing = state.recipients.length?
    '<label>Destinatário<select name="recipient">'+option("","Selecione uma pessoa",!draft.recipient)+
    state.recipients.map(r=>option(r.id,r.name+(r.email?" · "+r.email:""),r.id===draft.recipient)).join("")+'</select></label>':"";
  if(!draft.adding){
    return existing+'<div class="actions">'+button("share-add-recipient","+ Novo destinatário","","subtle")+'</div>';
  }
  return '<div class="share-fields">'+textInput("Nome ou identificação","name",draft.name,"required maxlength=180")+
    textInput("E-mail (opcional)","email",draft.email,"type=email maxlength=254 autocomplete=email")+
    '</div>'+(existing?'<div class="actions">'+button("share-select-recipient","Usar destinatário existente","","subtle")+'</div>':"");
}
function shareAccess(draft){
  const methods = Object.entries(shareMethods).map(([mode,description])=>
    '<label class="share-method"><input type="radio" name="mode" value="'+mode+'" aria-label="'+modeName(mode)+
    '" aria-describedby="share-method-'+mode+'" '+(draft.mode===mode?"checked":"")+'><span><strong>'+modeName(mode)+
    '</strong><span id="share-method-'+mode+'">'+description+'</span></span></label>').join("");
  return '<fieldset class="share-fieldset"><legend class="share-sr">Modalidade de acesso</legend><div class="share-methods">'+methods+
    '</div><p class="share-hint share-method-note" data-share-method-note></p></fieldset>'+
    '<div data-share-email hidden>'+textInput("E-mail do destinatário","recipientEmail",draft.recipientEmail,
      "type=email maxlength=254 autocomplete=email disabled")+'</div>'+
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
  return '<div class="share-review"><div><h4>'+(summary.kind==="playlist"?e(summary.playlistTitle||"Faixas da playlist"):"Faixa")+'</h4>'+shareTrackList(summary.trackIds)+
    '</div><div>'+shareFacts(summary)+'</div></div>'+
    (draft.mode==="code"?'<div class="share-code">'+shareCode(draft.code,!!draft.draftId)+'</div>':"")+
    '<p class="share-hint">Cada versão recebe uma marca individual vinculada a este convite. A cópia é validada antes de ficar disponível na sala.</p>';
}
function shareSidebar(draft){
  const recipient=at("recipients",draft.recipient);
  return '<section class="share-summary" aria-label="Resumo do convite"><h4>Resumo do convite</h4><dl>'+
    '<dt>'+(draft.kind==="track"?"Faixa":draft.kind==="playlist"?"Playlist":"Conteúdo")+'</dt><dd data-share-side-count>'+
    (draft.kind?(draft.playlistTitle?'<strong>'+e(draft.playlistTitle)+'</strong>':"")+shareTrackList(draft.versions):shareCount(draft.versions.length))+'</dd>'+
    (draft.step>0 && recipient?'<dt>Destinatário</dt><dd>'+e(recipient.name)+'</dd>':"")+
    (draft.step===2?'<dt>Modalidade</dt><dd data-share-side-mode>'+modeName(draft.mode)+'</dd>':"")+
    '</dl></section>';
}
function showShareStep(error=""){
  const draft=shareDraft;
  const [step,title]=shareSteps[draft.step];
  const first=draft.firstStep;
  const dialogTitle=draft.kind==="track"?"Compartilhar faixa":draft.kind==="playlist"?"Compartilhar playlist":"Criar convite";
  const descriptions=[
    "Escolha a faixa que quer compartilhar.",
    draft.adding?"Cadastre a pessoa que vai receber o link.":"Escolha quem vai receber o link.",
    "Defina como a pessoa entra na sala e as restrições das cópias.",
    "Confira o conteúdo e as condições de acesso."
  ];
  const stepper='<ol class="share-stepper'+(first?' share-stepper-short':'')+'" aria-label="Etapas do convite">'+shareSteps.slice(first).map(([id,label],offset)=>{
    const index=offset+first;
    const current=index===draft.step, finished=index<draft.step;
    const indicator='<span class="share-step-number" aria-hidden="true">'+(finished?'✓':String(offset+1).padStart(2,'0'))+'</span><span>'+label+'</span>';
    return '<li '+(current?'aria-current="step"':"")+' class="'+(finished?"share-step-complete":"")+'">'+
      (finished&&!draft.draftId?'<button type="button" data-act="share-step" data-id="'+index+'" aria-label="'+label+', concluída">'+indicator+'</button>':
        '<span class="share-step-label">'+indicator+(finished?'<span class="share-sr">, concluída</span>':"")+'</span>')+'</li>';
  }).join("")+'</ol>';
  const action=draft.step===3?(draft.draftId?"Tentar publicar novamente":"Marcar, validar e publicar"):
    draft.step===1&&draft.adding?"Criar e continuar":"Continuar";
  dialog(dialogTitle,'<div class="share-flow">'+stepper+
    '<form data-form="share-wizard"><section class="share-step'+(draft.step===3?" share-step-review":"")+'" data-share-step="'+step+
    '" aria-labelledby="share-step-title"><div class="share-step-body"><h3 id="share-step-title" tabindex="-1">'+title+
    '</h3><p class="share-step-intro">'+descriptions[draft.step]+'</p>'+
    [shareContent,shareRecipient,shareAccess,shareReview][draft.step](draft)+'</div>'+
    (draft.step===3?"":shareSidebar(draft))+'</section><div class="share-footer"><div class="error" role="alert" tabindex="-1"></div>'+
    '<div class="share-progress" data-share-progress hidden><span class="share-spinner" aria-hidden="true"></span>'+
    '<div><strong data-share-status></strong><p data-share-progress-detail></p></div></div><div class="share-sr" role="status" data-share-live></div><div class="share-footer-actions">'+
    (draft.draftId?button("close","Voltar ao estúdio"):draft.step>first?button("share-step","Voltar",String(draft.step-1)):button("close","Cancelar"))+
    '<button class="primary">'+action+'</button></div></div></form></div>');
  const form=modal.querySelector("[data-form=share-wizard]");
  if(draft.step===0)updateShareContent(form);
  if(draft.step===2)updateShareMethod(form);
  modal.querySelector(".modal-content").scrollTop=0;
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
      if(raw.has("versions"))draft.versions=raw.getAll("versions");
      draft.filter=raw.get("filter");
      break;
    case 1:
      if(draft.adding)Object.assign(draft,{name:raw.get("name"),email:raw.get("email")});
      else {
        const recipient=raw.get("recipient");
        if(recipient!==draft.recipient)draft.recipientEmail="";
        draft.recipient=recipient;
      }
      break;
    case 2:
      Object.assign(draft,Object.fromEntries(raw),{allowSeek:raw.has("allowSeek"),advanced:!!form.querySelector("details[open]")});
      break;
    case 3:
      if(raw.has("code"))draft.code=raw.get("code");
      break;
  }
}
function updateShareContent(form,render=true){
  const draft=shareDraft;
  if(render)form.querySelector("[data-share-results]").innerHTML=shareVersionResults(draft);
  const label=shareCount(draft.versions.length);
  form.querySelector("[data-share-count]").textContent=label;
  form.querySelector("[data-share-side-count]").textContent=label;
}
function updateShareMethod(form){
  const draft=shareDraft, email=at("recipients",draft.recipient)?.email;
  const note=form.querySelector("[data-share-method-note]");
  const missing=shareNeedsEmail(draft.mode)&&!email;
  const field=form.elements.namedItem("recipientEmail");
  field.closest("[data-share-email]").hidden=!missing;
  field.disabled=!missing;
  field.required=missing;
  let message="";
  if(shareNeedsEmail(draft.mode))message=email?"E-mail autorizado: "+email:"Adicione o e-mail para continuar com esta modalidade.";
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
    const count=draft.versions.length;
    if(!count)return shareError(form,"Selecione uma faixa.");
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
        draft.name=draft.email=draft.recipientEmail="";
        draft.step=2;
        if(panel===2)draw();
        showShareStep();
      }catch(error){
        if(shareDraft===draft&&modal.open){
          shareBusy(form);
          shareError(form,error.message);
        }
      }finally{draft.pending=false;}
      return;
    }
    if(!at("recipients",draft.recipient))return shareError(form,"Selecione o destinatário do convite.");
  }
  if(draft.step===2){
    if(draft.expiresAt&&!(new Date(draft.expiresAt).getTime()>Date.now())){
      return shareError(form,"Escolha uma data e hora futuras para a expiração.");
    }
    const recipient=at("recipients",draft.recipient);
    if(shareNeedsEmail(draft.mode)&&!recipient?.email){
      draft.pending=true;
      shareBusy(form,"Salvando e-mail");
      try{
        const saved=await api("recipient-email",{id:draft.recipient,email:draft.recipientEmail});
        if(shareDraft!==draft)return;
        recipient.email=saved.email;
        if(panel===2)draw();
      }catch(error){
        if(shareDraft===draft&&modal.open){
          shareBusy(form);
          shareError(form,error.message);
        }
        return;
      }finally{draft.pending=false;}
    }
  }
  if(draft.step<3){
    draft.step++;
    showShareStep();
    return;
  }
  if(draft.mode==="code"&&draft.code&&(draft.code.trim()!==draft.code||[...draft.code].length<6||[...draft.code].length>64)){
    return shareError(form,"Use um código de 6 a 64 caracteres, sem espaços nas extremidades.");
  }
  draft.pending=true;
  try{
    if(!draft.draftId){
      shareBusy(form,"Salvando rascunho");
      const {recipient,mode,maxPlays,maxSessions,sessionMinutes,allowSeek}=draft;
      draft.requestId ||= crypto.randomUUID();
      const result=await api("share",{id:draft.requestId,recipient,mode,versions:draft.versions,maxPlays,maxSessions,sessionMinutes,allowSeek,
        ...(draft.artworkPlaylist?{artworkPlaylist:draft.artworkPlaylist}:{}),
        expiresAt:draft.expiresAt?new Date(draft.expiresAt).toISOString():""});
      draft.draftId=result.id;
    }
    shareBusy(form,"Processando publicação",shareProcessing);
    const result=await api("publish",{id:draft.draftId,...(draft.mode==="code"?{code:draft.code}:{})});
    if(shareDraft!==draft)return;
    showLink(result,shareSummary(draft));
    refresh(mutationSections.publish).catch(error=>toast(error.message));
  }catch(error){
    if(shareDraft===draft&&modal.open){
      draft.pending=false;
      showShareStep(error.message);
      if(draft.draftId)refresh(mutationSections.publish).catch(refreshError=>toast(refreshError.message));
    }
  }finally{draft.pending=false;}
}
function moveShareStep(index){
  if(!shareDraft||shareDraft.pending||shareDraft.draftId||index<shareDraft.firstStep||index>=shareDraft.step)return;
  readShareStep(modal.querySelector("[data-form=share-wizard]"));
  shareDraft.step=index;
  showShareStep();
}
function switchShareRecipient(adding){
  if(!shareDraft||shareDraft.pending||shareDraft.step!==1)return;
  readShareStep(modal.querySelector("[data-form=share-wizard]"));
  shareDraft.adding=adding;
  showShareStep();
  if(adding)modal.querySelector('[name="name"]').focus();
}
function shareDetail(id){
  const s=at("shares",id), summary=savedShareSummary(s);
  const canRevoke=s.status==="active"||s.status==="draft";
  dialog(shareTitle(s,summary.trackIds),'<div class="share-detail">'+shareBreadcrumb("Detalhes do convite")+
    '<div class="share-review"><div><h3>'+statusName(s.status)+'</h3>'+shareTrackList(summary.trackIds,true)+'</div><div>'+shareFacts(summary)+'</div></div>'+
    '<p class="soft">Criado em '+e(dt(s.created))+'</p>'+
    (s.status==="draft"?forms("publish",'<input type="hidden" name="id" value="'+e(id)+'">'+(s.mode==="code"?shareCode():""),"Marcar, validar e publicar"):"")+
    '</div>',(s.status==="active"?button("link","Ver link e código",id,"primary")+button("open-invite","Abrir convite",id):"")+
    (s.status!=="draft"?button("manage-history","Ver atividade",id):"")+
    (canRevoke?rowMenu(s.recipient,button("confirm-revoke","Revogar",id,"subtle secondary-delete")+deleteButton("shares",id)):deleteButton("shares",id)));
}
async function openInvite(id){
  const tab=window.open("about:blank","_blank");
  if(tab)tab.opener=null;
  try{
    const result=await api("link",{id});
    const url=new URL(result.url);
    if(!["http:","https:"].includes(url.protocol)||!url.pathname.startsWith("/listen/"))throw new Error("Link do convite inválido.");
    if(tab&&!tab.closed)tab.location.replace(url.href);
    else showLink(result,savedShareSummary(at("shares",id)));
  }catch(error){
    tab?.close();
    throw error;
  }
}
function showLink(result,summary){
  shareDraft=null;
  const code=result.inviteCode?.match(/.{4}/g)?.join("-");
  dialog("Convite publicado",'<div class="share-result">'+shareBreadcrumb("Convite publicado")+
    '<div class="share-link"><label>Link do convite<input id="share-url" readonly spellcheck="false" value="'+e(result.url)+'"></label>'+
    button("copy","Copiar link","share-url","primary")+'</div>'+
    (code?'<div class="share-link"><label>Código do convite<input id="share-invite-code" readonly spellcheck="false" value="'+e(code)+'"></label>'+button("copy","Copiar código","share-invite-code")+'</div>':
      '<p>O código está indisponível no momento. Você ainda pode copiar o link.</p>')+
    (result.fixedCode?'<div class="share-link"><label>Código fixo<input id="share-fixed-code" readonly spellcheck="false" value="'+e(result.fixedCode)+'"></label>'+
      button("copy","Copiar código fixo","share-fixed-code")+'</div><p class="share-hint">Envie o código fixo por outro canal.</p>':
      summary.mode==="code"?'<p class="share-hint">O código fixo escolhido manualmente é exibido na publicação.</p>':"")+
    '<a class="share-open-link" href="'+e(result.url)+'" target="_blank" rel="noopener noreferrer">Abrir convite</a><div class="share-copy-feedback" role="status"></div>'+
    '<div class="share-review"><div><h3>'+(summary.kind==="playlist"?e(summary.playlistTitle||"Faixas da playlist"):"Faixa")+'</h3>'+shareTrackList(summary.trackIds)+'</div><div>'+shareFacts(summary)+'</div></div></div>');
  modal.querySelector("#share-url").focus({preventScroll:true});
}
async function copyInvite(field){
  const input=modal.querySelector("#"+field),feedback=modal.querySelector(".share-copy-feedback");
  const label=field==="share-url"?"Link":field==="share-fixed-code"?"Código fixo":"Código";
  try{
    await navigator.clipboard.writeText(input.value);
    feedback.textContent=label+" copiado.";
  }catch{
    input.select();
    feedback.textContent=label+" selecionado. Use o comando de copiar do navegador.";
  }
}
function modalBusy(){
  return shareDraft?.pending||modal.querySelector("form[data-resume][aria-busy='true']");
}
modal.addEventListener("cancel",event=>{if(modalBusy())event.preventDefault();});
modal.addEventListener("close",()=>{if(!modal.open)shareDraft=null;});
function selectHistory(id){
  selectedHistory=id;
  remoteHistory=null;
  historyRequest=null;
  historyError="";
  deletionSelection("events").clear();
  selectionAnchors.delete("events");
}
function renderHistory(){
  const results=root.querySelector("#history-results");
  if(!results)return;
  const action=document.activeElement?.dataset.act;
  const restoreFocus=results.contains(document.activeElement)&&["more-history","retry-history"].includes(action);
  results.innerHTML=historyResults();
  refreshSelectionBars(results);
  if(restoreFocus){
    const next=results.querySelector('[data-act="more-history"],[data-act="retry-history"],[role="alert"]');
    (next||root.querySelector('#history-share + .dropdown button'))?.focus({preventScroll:true});
  }
}
async function loadHistory(older=false){
  const id=selectedHistory;
  const before=older?remoteHistory?.nextBefore:undefined;
  if(!id||historyRequest||(older&&!before))return;
  const request={};
  historyRequest=request;
  try{
    const value=await api("events",{id,before});
    if(historyRequest!==request)return;
    historyError="";
    remoteHistory=older?{...value,events:[...remoteHistory.events,...value.events]}:value;
  }catch(err){
    if(historyRequest!==request)return;
    historyError=err.message;
  }finally{
    if(historyRequest===request){
      historyRequest=null;
      renderHistory();
    }
  }
}
function positionRowMenu(menu){
  const items=menu.querySelector(".row-menu-items");
  const anchor=menu.querySelector("summary").getBoundingClientRect();
  const dialog=menu.closest(".modal-content")||menu.closest("dialog");
  const bounds=dialog?.getBoundingClientRect();
  const dockTop=!dialog&&menu.closest("#root")&&!listen.hidden?listen.getBoundingClientRect().top:Infinity;
  const inset=8;
  const top=Math.max(0,(bounds?.top??0)+(dialog?.clientTop??0))+inset;
  const bottom=Math.min(document.documentElement.clientHeight,dockTop,
    bounds?bounds.top+dialog.clientTop+dialog.clientHeight:Infinity)-inset;
  const left=Math.max(0,(bounds?.left??0)+(dialog?.clientLeft??0))+inset;
  const right=Math.min(document.documentElement.clientWidth,
    bounds?bounds.left+dialog.clientLeft+dialog.clientWidth:Infinity)-inset;
  const below=Math.max(0,bottom-anchor.bottom-4);
  const above=Math.max(0,anchor.top-top-4);
  items.style.maxWidth=Math.max(1,Math.min(right-left,Math.max(right-anchor.left,anchor.right-left)))+"px";
  const openUp=items.scrollHeight+2>below&&above>below;
  menu.classList.toggle("row-menu-up",openUp);
  menu.classList.toggle("row-menu-start",anchor.right-items.offsetWidth<left&&right-anchor.left>anchor.right-left);
  items.style.maxHeight=Math.max(1,openUp?above:below)+"px";
}
document.addEventListener("toggle",event=>{
  if(event.target.matches?.(".row-menu[open]"))positionRowMenu(event.target);
},true);
window.addEventListener("resize",()=>{
  document.querySelectorAll(".row-menu[open]").forEach(positionRowMenu);
});
document.addEventListener("keydown",event=>{
  if(event.shiftKey&&event.key===" "&&event.target.matches?.("[data-library-version],[data-delete-kind]")){
    event.preventDefault();
    selectCheckbox(event.target,!event.target.checked,true);
    return;
  }
  if(event.key!=="Escape")return;
  const menu=event.target.closest(".row-menu[open]");
  if(!menu)return;
  event.preventDefault();
  menu.open=false;
  menu.querySelector("summary").focus();
});
document.addEventListener("click",async event=>{
  if(event.target.matches?.("[data-library-version],[data-delete-kind]")){
    selectCheckbox(event.target,event.target.checked,event.shiftKey);
  }
  const currentMenu=event.target.closest(".row-menu");
  for(const menu of document.querySelectorAll(".row-menu[open]")){
    if(menu!==currentMenu)menu.open=false;
  }
  const el=event.target.closest("[data-act]");if(!el)return;
  if(currentMenu){
    currentMenu.querySelector("summary").focus();
    currentMenu.open=false;
  }
  const act=el.dataset.act,id=el.dataset.id;
  try{
    if(act==="close"){event.preventDefault();if(!modalBusy())modal.close();}
    else if(act==="show-menu"){drawer.innerHTML=navigation(true);drawer.showModal();drawer.querySelector('[aria-current="page"]').focus();}
    else if(act==="hide-menu"){drawer.close();}
    else if(act==="policies"){if(drawer.open)drawer.close();dialog("Privacidade e termos",policies);}
    else if(act==="nav"){if(drawer.open)drawer.close();navigateTo(Number(id));}
    else if(act==="sub"){
      if(sub===id)return;
      resetSelectionMode();sub=id;filter="";listPages.set(sub,0);draw();
      root.querySelector('.tabs button.active')?.focus({preventScroll:true});
    }
    else if(act==="list-page"){
      const key=panel===0?sub:panel===1?"shares":"recipients";
      listPages.set(key,(listPages.get(key)||0)+Number(id));
      draw();
      (root.querySelector('.list-pages [data-id="'+id+'"]:enabled')||
        root.querySelector(".list-pages button:enabled"))?.focus({preventScroll:true});
    }
    else if(act==="share-page"){
      const form=el.closest("form");
      listPages.set("share-content",(listPages.get("share-content")||0)+Number(id));
      updateShareContent(form);
      (form.querySelector('.list-pages [data-id="'+id+'"]:enabled')||
        form.querySelector(".list-pages button:enabled"))?.focus({preventScroll:true});
    }
    else if(act==="import")importForm(id);
    else if(act==="import-for-share")importForm("","share");
    else if(act==="import-for-playlist")importForm("","playlist",id);
    else if(act==="listen"){if(modal.open)modal.close();preview(id);}
    else if(act==="copy-checksum"){
      const status=el.closest(".version-file").querySelector('[role="status"]');
      el.disabled=true;
      try{
        const {sha256}=await api("versions/"+id);
        await navigator.clipboard.writeText(sha256);
        status.textContent="SHA-256 copiado.";
      }catch{status.textContent="Não foi possível copiar o SHA-256.";}
      finally{el.disabled=false;}
    }
    else if(act==="stop-preview")stopPreview();
    else if(act==="share-current"&&versionPicker.value)shareForm([versionPicker.value],"track");
    else if(act==="share-track")shareForm([id],"track");
    else if(act==="share-selection"){
      const selected=selectedLibraryVersions();
      if(selected.length>1)shareForm(selected,"playlist");
    }
    else if(act==="share-playlist")shareForm(playlistVersions(id),"playlist",at("playlists",id)?.title,id);
    else if(act==="artwork")showArtwork(id);
    else if(act==="remove-artwork"){el.disabled=true;await updateArtwork(id);}
    else if(act==="delete-item"||act==="delete-selected")confirmDeletion(el.dataset.kind,act==="delete-item"?[id]:deletionIds(el.dataset.kind));
    else if(act==="delete-execute")await executeDeletion();
    else if(act==="delete-cancel"){if(!pendingDeletion?.busy)deleteDialog.close();}
    else if(act==="toggle-selection")toggleSelection(el);
    else if(act==="select-all")toggleAllSelection(el);
    else if(act==="pick-primary")pickPrimary(id);
    else if(act==="set-primary")await selectPrincipal(id);
    else if(act==="detail"){selectingVersions=false;deletionSelection("versions").clear();selectionAnchors.delete("versions");demoDetail(id);}
    else if(act==="edit-track")trackEditForm(id);
    else if(act==="marked-copy-new")markedCopyForm(id);
    else if(act==="marked-copy-list")await markedCopyList(id);
    else if(act==="marked-copy-import")importForm("","marked-copy");
    else if(act==="new-recipient")recipientForm();
    else if(act==="edit-recipient")recipientForm(id);
    else if(act==="recipient-detail")recipientDetail(id);
    else if(act==="edit-playlist")playlistForm(id);
    else if(act==="playlist-detail")playlistDetail(id);
    else if(act==="new-share")shareForm();
    else if(act==="share-detail")shareDetail(id);
    else if(act==="share-step")moveShareStep(Number(id));
    else if(act==="share-add-recipient")switchShareRecipient(true);
    else if(act==="share-select-recipient")switchShareRecipient(false);
    else if(act==="more-history")await loadHistory(true);
    else if(act==="retry-history")await loadHistory();
    else if(act==="manage-history"){
      if(modal.open)modal.close();
      selectHistory(id);navigateTo(3);
      await loadHistory();
      root.querySelector('[data-act="toggle-selection"]')?.focus();
    }
    else if(act==="move-up"){const row=el.parentElement;if(row.previousElementSibling)row.parentElement.insertBefore(row,row.previousElementSibling);}
    else if(act==="link")showLink(await api("link",{id}),savedShareSummary(at("shares",id)));
    else if(act==="open-invite")await openInvite(id);
    else if(act==="copy")await copyInvite(id);
    else if(act==="logout"){
      const result=await api("logout",{});
      if(result.logout){location.assign(result.logout);return;}
      resetSelectionMode();selectHistory("");state=null;report=null;csrf="";login();
    }
    else if(act==="archive"){await api("demo",{id,action:"archive"});modal.close();await refresh(["demos","history"]);}
    else if(act==="confirm-revoke"){
      dialog("Revogar acesso?",'<p>O acesso será encerrado na distribuição. A revogação é permanente.</p><div class="actions section">'+button("do-revoke","Revogar acesso",id,"danger")+button("close","Cancelar")+'</div>');
    }else if(act==="do-revoke"){await api("revoke",{id});modal.close();await refresh(["shares","history"]);}
    else if(act==="usage"){const u=await api("usage");document.querySelector("#usage").innerHTML=facts([["Armazenamento",(u.storedBytes/1048576).toFixed(1)+" / "+(u.storageLimit/1048576).toFixed(1)+" MiB"],["Operações",u.operations+" / "+u.operationLimit],["Mês",u.month]]);}
    else if(act==="backup"){el.disabled=true;await api("backup",{});document.querySelector("#backup-result").textContent="Backup salvo na pasta privada de backups.";}
  }catch(err){
    if(modal.open){
      let msg=modal.querySelector(".error");
      if(!msg){
        msg=document.createElement("p");msg.className="error";msg.setAttribute("role","alert");
        modal.querySelector(".modal-content").prepend(msg);
      }
      msg.textContent=err.message;
      msg.scrollIntoView({block:"nearest"});
    }else toast(err.message);
  }finally{el.disabled=false;}
});
document.addEventListener("input",event=>{
  if(event.target.id!=="search")return;
  filter=event.target.value;
  listPages.set(sub,0);
  document.querySelector("#library-rows").innerHTML=libraryRows();
  refreshSelectionBars(root);
});
document.addEventListener("input",event=>{
  const input=event.target,form=input.form;
  if(input.matches("[data-version-search]")){
    const browser=input.closest(".version-browser");
    let found=false;
    browser.querySelectorAll("[data-version-label]").forEach(item=>{
      item.hidden=!versionMatches(item.dataset.versionLabel,input.value);
      found ||= !item.hidden;
    });
    browser.querySelector("[data-version-empty]").hidden=found;
    refreshSelectionBars(browser);
  }
  if(!shareDraft||form?.dataset.form!=="share-wizard")return;
  if(shareDraft.step===0&&["filter","versions"].includes(input.name)){
    readShareStep(form);
    if(input.name==="filter")listPages.set("share-content",0);
    updateShareContent(form,input.name==="filter");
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
document.addEventListener("change",event=>{
  if(event.target.id!=="history-share")return;
  resetSelectionMode();
  selectHistory(event.target.value);
  renderHistory();
  void loadHistory();
});
document.addEventListener("submit",async event=>{
  const f=event.target.closest("form[data-form]");if(!f)return;event.preventDefault();
  const operation=f.dataset.form,raw=new FormData(f),data=Object.fromEntries(raw);
  if(operation==="share-wizard"){await advanceShare(f);return;}
  const submit=f.querySelector("button.primary"),err=f.querySelector(".error"),busy=f.querySelector(".busy");
  const resume=operation==="import"?f.dataset.resume:"";
  if(submit.disabled)return;
  if(resume||operation==="marked-copies")f.setAttribute("aria-busy","true");
  submit.disabled=true;err.textContent="";busy.textContent=({publish:shareProcessing,import:"Importando e analisando o áudio…",investigate:"Analisando o arquivo…","marked-copies":"Aplicando e validando a marca…"}[operation]||"");
  try{
    if(operation==="artwork"){
      const file=raw.get("file");
      if(!file?.size||file.size>8*1024**2)throw new Error("Escolha uma imagem de até 8 MiB.");
      await updateArtwork(f.dataset.artwork,file);
      return;
    }
    let result=resume?completedImports.get(f):undefined;
    if(!result&&(operation==="import"||operation==="investigate")){
      const file=data.file;delete data.file;data.suffix=file.name.includes(".")?"."+file.name.split(".").pop().toLowerCase():"";
      data.speed=raw.has("speed");
      if(file.size>512*1024**2)throw new Error("O máximo por arquivo é 512 MiB.");
      const bytes=new TextEncoder().encode(JSON.stringify(data));
      result=await api(operation,undefined,{"X-Studio-Metadata":btoa(String.fromCharCode(...bytes))},file);
      if(resume)completedImports.set(f,result);
    }else if(!result){
      if(operation==="playlist")data.items=raw.getAll("items");
      if(operation==="login")data.remember=raw.has("remember");
      result=await api(operation,data);
    }
    if(operation==="login")csrf=result.csrf;
    if(operation==="investigate")report=result;
    if(operation==="marked-copies"){
      while(result.status==="processing"&&modal.open&&modal.contains(f)){
        await new Promise(resolve=>setTimeout(resolve,1200));
        result=await api("marked-copies/"+encodeURIComponent(result.id)+"/status");
      }
      if(!modal.open||!modal.contains(f))return;
      if(result.status!=="ready")throw new Error(result.error||"Não foi possível gerar a cópia.");
      dialog("Cópia pronta",facts([["Destino",data.destination]]),button("marked-copy-list","Ver cópias rastreáveis")+markedCopyDownload(result.id));
      return;
    }
    if(resume){
      if(!modal.open||!modal.contains(f))return;
      await refresh(mutationSections.import);
      if(!modal.open||!modal.contains(f))return;
      const imported=at("versions",result.id);
      if(!imported)throw new Error("A faixa foi importada. Atualize a página para localizá-la.");
      if(resume==="share")shareForm([imported.id],"track");
      else if(resume==="marked-copy")markedCopyForm(imported.demo_id,imported.id);
      else playlistForm(f.dataset.playlist,imported.demo_id);
      return;
    }
    if(modal.open)modal.close();
    await refresh(mutationSections[operation]);
    if(operation==="track-edit"&&data.id===activeDemoId){
      const track=at("demos",data.id);
      if(track)document.querySelector("#listen-title").textContent=track.title;
    }
    if(operation==="publish")showLink(result,savedShareSummary(at("shares",data.id)));
    else if(operation==="import"){sub="ativas";filter="";navigateTo(0,false);preview(result.id,false);toast("Faixa importada. Clique em reproduzir para ouvir.");}
    else if(operation!=="login" && operation!=="investigate")toast("Alterações salvas.");
  }catch(error){err.textContent=error.message;}finally{busy.textContent="";submit.disabled=false;f.removeAttribute("aria-busy");}
});
refresh().then(restoreDetails).catch(err=>{
  if(state)toast(err.message);
  else if(accessAuth)root.querySelector("main p").textContent=err.message;
  else login();
});
