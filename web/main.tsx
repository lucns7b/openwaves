import { useEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { api, clock, errorText, type Mode, type Room } from './api'
import { brand, localStudio } from './brand'
import { Icon } from './Icon'
import { Player } from './Player'
import './style.css'

const route = /^\/listen\/([a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12})\/?$/i
const id=location.pathname.match(route)?.[1]
const path='/api/rooms/'+id
let invitation=location.hash.slice(1)
if (invitation) history.replaceState(null,'',location.pathname)

function Cover(){return <figure className="cover"><img src={brand.cover} alt="Guitarrista de costas sob a luz de um palco"/><figcaption><span className="cover-name">{brand.artist}</span><span className="cover-edition">{brand.collection}</span></figcaption></figure>}

function App(){
  const [room,setRoom]=useState<Room|null>(null)
  const [mode,setMode]=useState<Mode|null>(null)
  const [busy,setBusy]=useState(!!id)
  const [error,setError]=useState('')
  const [code,setCode]=useState('')
  const [address,setAddress]=useState('')
  const [sent,setSent]=useState(false)
  const [selected,setSelected]=useState('')
  const loadRoom=async()=>{const data=await api<Room>(path);setRoom(data);setSelected(data.tracks[0]?.id||'')}
  useEffect(()=>{if(!id)return
    async function enter(){
      try {await loadRoom();invitation='';return} catch { /* An invitation may open a new session. */ }
      if (!invitation) {setError('Abra o link completo que você recebeu para entrar nesta sala.');setBusy(false);return}
      try{const info=await api<{mode:Mode}>(path+'/inspect',{token:invitation});setMode(info.mode)}
      catch(e){setError(errorText(e))}
      setBusy(false)
    }
    void enter().finally(()=>setBusy(false))
  },[])
  async function unlock(e:FormEvent){
    e.preventDefault();setBusy(true);setError('')
    try {await api(path+'/unlock',{token:invitation,...(mode==='link'?{}:{code})});await loadRoom();invitation='';setCode('')}
    catch(e){setError(errorText(e))} finally {setBusy(false)}
  }
  async function email(){
    setBusy(true);setError('')
    try{await api(path+'/email',{token:invitation});setSent(true)}catch(e){setError(errorText(e))}finally{setBusy(false)}
  }
  async function logout(){
    try{await api(path+'/logout',{});location.replace('/')}catch(e){setError(errorText(e))}
  }
  function open(e:FormEvent){
    e.preventDefault()
    try{const url=new URL(address.trim());if(url.origin!==location.origin||!route.test(url.pathname)||!url.hash)throw Error();location.assign(url.href)}
    catch{setError('Cole o link completo de um convite deste OpenWaves.')}
  }
  const track=room?.tracks.find(t=>t.id===selected)
  return <div className="shell">
    <header><a href="/" className="brand" aria-label="OpenWaves, início"><img src="/mark.svg" alt=""/>{brand.app}</a><div className="header-actions">{room?<button onClick={logout}><Icon name="exit"/> Sair</button>:localStudio?<a href={localStudio}>Estúdio local <Icon name="external" size={15}/></a>:<span><Icon name="lock" size={15}/> Acesso privado</span>}</div></header>
    <main>
      <div className="page-heading"><div className="section-tag"><span className="status-dot"/> {brand.artist} <span className="slash">/</span> {brand.collection}</div><h1>Sala de escuta<span>.</span></h1></div>
      <div className={'layout '+(room?'listening':'')}>
        <Cover/>
        <div className="panel">
          {!room ? <section aria-label="Acesso à sala" className="gate"><div className="section-tag"><Icon name="lock" size={15}/> ACESSO INDIVIDUAL</div>
            <h2>{!id?'Seu convite':mode==='email'?'Verificação por e-mail':mode==='code'?'Código de acesso':mode==='link'?'Convite privado':busy?'Abrindo a sala…':'Convite indisponível'}</h2>
            {!id?<><p>Cole o link enviado pela banda para acessar as faixas compartilhadas com você.</p><form onSubmit={open}><label htmlFor="invite">Link do convite</label><div className="inputbox"><Icon name="link"/><input id="invite" type="text" autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder="Cole seu link aqui" value={address} onChange={e=>setAddress(e.target.value)} required/></div><button className="primary" type="submit">Abrir convite <Icon name="arrow"/></button></form></>:
              mode?<><p>{mode==='link'?'Entre para ver as faixas que a banda compartilhou com você.':mode==='code'?'Digite o código que acompanhou seu convite.':sent?'Enviamos um código temporário para o endereço autorizado pela banda.':'Solicite um código temporário para o endereço autorizado pela banda.'}</p>
              {mode==='email'&&!sent?<button className="primary" disabled={busy} onClick={email}>Enviar código <Icon name="arrow"/></button>:<form onSubmit={unlock}>
                {mode!=='link'&&<><label htmlFor="code">Código de acesso</label><input id="code" type={mode==='code'?'password':'text'} autoComplete="one-time-code" required maxLength={128} value={code} onChange={e=>setCode(e.target.value)}/></>}
                <button className="primary" disabled={busy}>{busy?'Aguarde…':'Entrar na sala'} <Icon name="arrow"/></button>
                {mode==='email'&&<button type="button" className="subtle" onClick={email} disabled={busy}>Reenviar código</button>}
              </form>}</>:!busy&&<a className="subtle" href="/">Abrir outro convite</a>}
            {error&&<p role="alert" className="notice">{error}</p>}
          </section>:<>
            {track && <Player key={track.id} track={track} path={path} allowSeek={room.allowSeek} remaining={room.remaining} onGrant={(grantId,remaining)=>setRoom(r=>r&&({...r,remaining,tracks:r.tracks.map(t=>t.id===selected?{...t,grantId}:t)}))}/>}
            <section className="tracks"><div className="list-heading"><h3>Faixas</h3><span>{String(room.tracks.length).padStart(2,'0')}</span></div>
            {room.tracks.map((t,i)=><button key={t.id} className="track" aria-pressed={t.id===selected} onClick={()=>setSelected(t.id)}><span className="index">{String(i+1).padStart(2,'0')}</span><span><strong>{t.title}</strong><small>{t.version}</small></span><time>{clock(t.duration)}</time></button>)}</section>
            <dl className="details"><div><dt>Destinatário</dt><dd>{room.recipient}</dd></div><div><dt>Reproduções disponíveis</dt><dd>{room.remaining??'Ilimitadas'}</dd></div>{room.expiresAt&&<div><dt>Convite válido até</dt><dd>{new Date(room.expiresAt).toLocaleString('pt-BR')}</dd></div>}</dl>
            {error&&<p role="alert" className="notice">{error}</p>}
          </>}
          <aside className="confidential"><Icon name="phones" size={22}/><div><strong>Escuta confidencial</strong><p>Cada cópia leva uma marca individual. Mantenha o áudio e seu convite em particular.</p></div></aside>
        </div>
      </div>
    </main>
    <footer><span>{brand.app}</span><span>{brand.artist} <span className="slash">/</span> {brand.collection}</span></footer>
  </div>
}
createRoot(document.getElementById('root')!).render(<App/>)
