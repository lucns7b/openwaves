import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import {
  accessNotice, api, ApiError, clock, errorNotice,
  type AccessNotice, type Invitation, type Mode, type Room,
} from './api'
import { brand } from './brand'
import { GoogleIcon, Icon } from './Icon'
import { Player } from './Player'
import './style.css'

const route = /^\/listen\/([a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12})\/?$/i
const id = location.pathname.match(route)?.[1]
const path = '/api/rooms/' + id
const tokenKey = 'openwaves:google:' + id
const googleResult = new URLSearchParams(location.search).get('auth')
const googleReasons = new Set([
  'google_required', 'google_unconfigured', 'google_cancelled', 'google_invalid', 'google_unavailable',
  'email_unauthorized', 'share_revoked', 'share_expired', 'session_unavailable',
])
const callbackNotice = googleResult && googleReasons.has(googleResult) ? accessNotice(googleResult) : null

function readGoogleInvite() {
  try {
    const stored = JSON.parse(sessionStorage.getItem(tokenKey) || 'null')
    if (stored && typeof stored.token === 'string' && stored.expires > Date.now()) return stored.token
    sessionStorage.removeItem(tokenKey)
  } catch { /* Storage can be disabled. */ }
  return ''
}

let invitation = location.hash.slice(1) || (id ? readGoogleInvite() : '')
if (location.hash || googleResult) history.replaceState(null, '', location.pathname)

function clearInvitation() {
  invitation = ''
  try { sessionStorage.removeItem(tokenKey) } catch { /* Storage can be disabled. */ }
}

const formatDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeStyle: 'short' })
const gateCopy: Record<Mode, { title: string; detail: string }> = {
  link: {
    title: 'Convite privado',
    detail: 'Seu link confirma o acesso. Entre na sala para ouvir as faixas compartilhadas com você.',
  },
  code: {
    title: 'Código de acesso',
    detail: 'Digite o código que acompanhou seu convite para liberar a audição.',
  },
  email: {
    title: 'Verificação por e-mail',
    detail: 'Solicite um código temporário para enviarmos ao endereço autorizado.',
  },
  google: {
    title: 'Confirme com Google',
    detail: 'Entre com a conta Google vinculada ao endereço que recebeu o convite.',
  },
}

function Cover() {
  return <figure className="cover">
    <img src={brand.cover} alt="Guitarrista de costas sob a luz de um palco"/>
    <figcaption aria-hidden="true">{brand.artist}</figcaption>
  </figure>
}

function Notice({ notice }: { notice: AccessNotice }) {
  return <div role="alert" className="notice">
    <strong>{notice.title}</strong>
    <p>{notice.detail}</p>
  </div>
}

function Details({ access, listening }: { access: Invitation; listening: boolean }) {
  return <section className="access" aria-labelledby="access-heading">
    <h2 id="access-heading" className="access-heading">Sobre seu acesso</h2>
    <dl className="details">
      {access.recipient && <div><dt>Destinatário</dt><dd>{access.recipient}</dd></div>}
      {'remaining' in access && <div>
        <dt>Reproduções disponíveis</dt><dd>{access.remaining ?? 'Ilimitadas'}</dd>
      </div>}
      {access.expiresAt && <div>
        <dt>Convite válido até</dt>
        <dd><time dateTime={access.expiresAt}>{formatDate.format(new Date(access.expiresAt))}</time></dd>
      </div>}
    </dl>
    {listening && <p>O início de uma faixa usa uma reprodução. Pausar e retomar na mesma sessão mantém a escuta.</p>}
    <p className="privacy-note"><Icon name="lock" size={14}/> Cada cópia de áudio recebe uma marca individual para proteger as gravações.</p>
  </section>
}

function App() {
  const [room, setRoom] = useState<Room | null>(null)
  const [info, setInfo] = useState<Invitation | null>(null)
  const [busy, setBusy] = useState(!!id)
  const [error, setError] = useState<AccessNotice | null>(callbackNotice)
  const [code, setCode] = useState('')
  const [address, setAddress] = useState('')
  const [sent, setSent] = useState(false)
  const [selected, setSelected] = useState(0)
  const [volume, setVolume] = useState(.85)
  const [muted, setMuted] = useState(false)
  const selectionFocus = useRef<'previous' | 'next' | 'initial' | null>(null)
  const track = room?.tracks[selected]

  async function loadRoom(moveFocus = false) {
    const data = await api<Room>(path)
    if (moveFocus) selectionFocus.current = 'initial'
    setRoom(data)
    setSelected(0)
    clearInvitation()
    setCode('')
    setError(null)
  }

  async function enter() {
    setBusy(true)
    setError(callbackNotice)
    try {
      try {
        await loadRoom()
        return
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) throw error
        if (!invitation) {
          setError(callbackNotice ?? (error.reason === 'session_required' ? accessNotice('link_required') : errorNotice(error)))
          return
        }
      }
      const data = await api<Invitation>(path + '/inspect', { token: invitation })
      setInfo(data)
      if (data.mode !== 'google') setError(null)
    } catch (error) {
      if (error instanceof ApiError && (error.reason === 'share_revoked' || error.reason === 'share_expired')) clearInvitation()
      setError(errorNotice(error))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => { if (id) void enter() }, [])

  useEffect(() => {
    if (!selectionFocus.current || !track) return
    const action = selectionFocus.current
    selectionFocus.current = null
    const control = action === 'initial' ? null : document.querySelector<HTMLButtonElement>('#' + action + '-track')
    if (control && !control.disabled) control.focus()
    else document.getElementById('track-heading')?.focus({ preventScroll: action !== 'initial' })
  }, [track?.id])

  async function unlock(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api(path + '/unlock', { token: invitation, ...(info?.mode === 'link' ? {} : { code }) })
      await loadRoom(true)
    } catch (error) { setError(errorNotice(error)) }
    finally { setBusy(false) }
  }

  async function email() {
    setBusy(true)
    setError(null)
    try {
      await api(path + '/email', { token: invitation })
      setSent(true)
    } catch (error) { setError(errorNotice(error)) }
    finally { setBusy(false) }
  }

  async function google() {
    setBusy(true)
    setError(null)
    try {
      const result = await api<{ url: string }>(path + '/google/start', { token: invitation })
      const destination = new URL(result.url)
      if (destination.origin !== 'https://accounts.google.com' || destination.pathname !== '/o/oauth2/v2/auth') {
        setError(accessNotice('google_invalid'))
        return
      }
      try { sessionStorage.setItem(tokenKey, JSON.stringify({ token: invitation, expires: Date.now() + 10 * 60_000 })) }
      catch { /* The original link allows a new attempt if storage is unavailable. */ }
      location.assign(destination.href)
      return
    } catch (error) { setError(errorNotice(error)) }
    finally { setBusy(false) }
  }

  async function logout() {
    setBusy(true)
    setError(null)
    try {
      await api(path + '/logout', {})
      location.replace('/')
    } catch (error) { setError(errorNotice(error)) }
    finally { setBusy(false) }
  }

  function open(event: FormEvent) {
    event.preventDefault()
    try {
      const url = new URL(address.trim())
      if (url.origin !== location.origin || !route.test(url.pathname) || !url.hash) throw Error()
      location.assign(url.href)
    } catch { setError(accessNotice('invalid_link')) }
  }

  function recordGrant(trackId: string, grantId: string, remaining: number | null) {
    setRoom((current) => current && ({
      ...current,
      remaining: current.remaining === null || remaining === null ? remaining : Math.min(current.remaining, remaining),
      tracks: current.tracks.map((item) => item.id === trackId ? { ...item, grantId } : item),
    }))
  }

  const copy = info ? gateCopy[info.mode] : null
  const access = room ?? info

  return <div className="shell">
    <header className="site-header">
      <div className="brand">{brand.artist}</div>
      <div className="header-actions">
        {room ? <><span className="header-tag">Sala privada</span><button className="text-button" onClick={logout} disabled={busy}><Icon name="exit" size={15}/> Sair</button></>
          : <span className="header-tag">Escuta privada</span>}
      </div>
    </header>
    <main className={'room-layout ' + (room ? 'listening' : 'entry')}>
      <Cover/>
      <div className="content">
        {room ? <>
          {track ? <Player key={track.id} track={track} path={path} allowSeek={room.allowSeek} remaining={room.remaining}
            index={selected} trackCount={room.tracks.length} volume={volume} muted={muted}
            onVolume={(value) => { setVolume(value); setMuted(false) }}
            onMute={() => { if (volume === 0) { setVolume(.85); setMuted(false) } else setMuted(!muted) }}
            onNavigate={(action) => { selectionFocus.current = action; setSelected(selected + (action === 'next' ? 1 : -1)) }}
            onGrant={recordGrant}/> :
            <section className="gate">
              <h1>Sala de escuta<span className="heading-dot">.</span></h1>
              <p>Nenhuma faixa está disponível neste convite.</p>
            </section>}
          {room.tracks.length > 0 && <section className="tracks" aria-labelledby="tracks-heading">
            <div className="list-heading"><h2 id="tracks-heading">Faixas</h2><span>{String(room.tracks.length).padStart(2, '0')}</span></div>
            <ol>
              {room.tracks.map((item, index) => <li key={item.id}>
                <button type="button" className="track" aria-pressed={index === selected} onClick={() => setSelected(index)}>
                  <span className="index" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                  <span className="track-name"><strong>{item.title}</strong><small>{item.version}</small></span>
                  <time>{clock(item.duration)}</time>
                </button>
              </li>)}
            </ol>
          </section>}
          {error && <Notice notice={error}/>}
        </> : <section className="gate" aria-labelledby="room-heading">
          {info && <span className="eyebrow"><Icon name="lock" size={13}/> Convite individual</span>}
          <h1 id="room-heading">Sala de escuta<span className="heading-dot">.</span></h1>
          <p className="gate-intro">{id ? 'Você recebeu um convite individual para ouvir gravações inéditas da SUNSE7.' :
            'Abra o link recebido para ouvir as gravações inéditas da SUNSE7.'}</p>
          {!id ? <form className="invite-form" onSubmit={open} noValidate>
            <label htmlFor="invite">Link do convite</label>
            <div className="inputbox">
              <Icon name="link" size={16}/>
              <input id="invite" type="url" autoCapitalize="none" autoComplete="off" spellCheck={false}
                placeholder="Cole o link aqui" value={address} onChange={(event) => setAddress(event.target.value)} required/>
            </div>
            <button className="primary" type="submit">Abrir convite <Icon name="arrow" size={16}/></button>
          </form> : copy && info ? <div className="gate-method">
            <h2>{copy.title}</h2>
            <p>{info.mode === 'email' && sent ? 'Enviamos um código de oito dígitos para o endereço autorizado. O código vale por 10 minutos.' : copy.detail}</p>
            {info.mode === 'google' ? <button type="button" className="google-button" disabled={busy} onClick={google}>
              <GoogleIcon/>{busy ? 'Abrindo Google…' : 'Entrar com Google'}
            </button> : info.mode === 'email' && !sent ? <button type="button" className="primary" disabled={busy} onClick={email}>
              {busy ? 'Enviando…' : 'Enviar código'} <Icon name="arrow" size={16}/>
            </button> : <form onSubmit={unlock}>
              {info.mode !== 'link' && <>
                <label htmlFor="code">Código de acesso</label>
                <input id="code" type={info.mode === 'code' ? 'password' : 'text'} autoComplete="one-time-code"
                  inputMode={info.mode === 'email' ? 'numeric' : undefined}
                  required maxLength={info.mode === 'email' ? 8 : 128}
                  value={code} onChange={(event) => setCode(event.target.value)}/>
              </>}
              <div className="gate-actions">
                <button className="primary" disabled={busy}>{busy ? 'Confirmando…' : 'Entrar na sala'} <Icon name="arrow" size={16}/></button>
                {info.mode === 'email' && <button type="button" className="text-button" onClick={email} disabled={busy}>Reenviar código</button>}
              </div>
            </form>}
          </div> : busy ? <p className="gate-loading" role="status"><i aria-hidden="true"/> Conferindo seu convite…</p> : null}
          {error && <Notice notice={error}/>}
          {id && !info && !busy && <div className="gate-actions">
            {invitation && <button type="button" className="primary" onClick={enter}>Tentar novamente <Icon name="retry" size={16}/></button>}
            <a className="text-button" href="/">Abrir outro convite</a>
          </div>}
        </section>}
      </div>
      {access ? <Details access={access} listening={!!room}/> :
        <p className="entry-note"><Icon name="phones" size={16}/> Os convites da SUNSE7 são privados e destinados a quem os recebeu.</p>}
    </main>
    <footer className="site-footer">
      <span>Sala de escuta privada · {brand.artist}</span>
      <span className="mono">{brand.app.toUpperCase()}</span>
    </footer>
  </div>
}

createRoot(document.getElementById('root')!).render(<App/>)
