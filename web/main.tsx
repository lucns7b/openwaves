import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import {
  accessNotice, api, ApiError, clock, errorNotice,
  type AccessNotice, type Invitation, type Mode, type Room,
} from './api'
import { brand } from './brand'
import { GoogleIcon, Icon } from './Icon'
import { Player } from './Player'
import { LegalLinks, LegalPage, legalPath } from './legal'
import './style.css'

const documentPage = legalPath(location.pathname)
const route = /^\/listen\/((?=[a-z0-9-]{8,71}\/?$)[a-z0-9]+(?:-[a-z0-9]+)*-[0-9a-f]{6}|[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12})\/?$/i
const id = location.pathname.match(route)?.[1]
const path = '/api/rooms/' + id
const loopback = (hostname: string) => ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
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

const entryInvite = history.state?.openwavesInvite
const fragment = id ? location.hash.slice(1) : ''
const retained = id && entryInvite?.id === id && entryInvite.expires > Date.now() &&
  typeof entryInvite.token === 'string' ? entryInvite : null
const incoming = fragment || (id && !retained ? readGoogleInvite() : '')
const pendingInvite = incoming ? { id, token: incoming, expires: Date.now() + 15 * 60_000 } : retained
let invitation = pendingInvite?.token || ''
if (!documentPage && (location.hash || googleResult || incoming || (entryInvite && !retained))) {
  history.replaceState(pendingInvite ? { openwavesInvite: pendingInvite } : null, '', location.pathname)
}

function clearInvitation() {
  invitation = ''
  if (history.state?.openwavesInvite) history.replaceState(null, '', location.pathname)
  try { sessionStorage.removeItem(tokenKey) } catch { /* Storage can be disabled. */ }
}

const formatDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeStyle: 'short' })
const gateTitles: Record<Mode, string> = {
  link: 'Abrir convite',
  code: 'Confirmar acesso',
  email: 'Verificação por e-mail',
  google: 'Entrar com Google',
}

function Cover({custom}: {custom: string | null}) {
  const [failed, setFailed] = useState<string | null>(null)
  const image = custom && failed !== custom ? custom : null
  return <figure className={image ? 'cover has-artwork' : 'cover'}>
    <img src={image ?? brand.cover} alt="" width={519} height={519} onError={() => setFailed(image)}/>
  </figure>
}

function Notice({ notice }: { notice: AccessNotice }) {
  return <div role="alert" className="notice">
    <strong>{notice.title}</strong>
    <p>{notice.detail}</p>
  </div>
}

function Details({ access }: { access: Invitation }) {
  if (!access.recipient && access.remaining == null && !access.expiresAt) return null
  return <section className="access" aria-labelledby="access-heading">
    <h2 id="access-heading" className="access-heading">Acesso</h2>
    <dl className="details">
      {access.recipient && <div><dt>Destinatário</dt><dd>{access.recipient}</dd></div>}
      {access.remaining != null && <div>
        <dt>Reproduções disponíveis</dt><dd>{access.remaining}</dd>
      </div>}
      {access.expiresAt && <div>
        <dt>Convite válido até</dt>
        <dd><time dateTime={access.expiresAt}>{formatDate.format(new Date(access.expiresAt))}</time></dd>
      </div>}
    </dl>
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
  const [workspaceCover, setWorkspaceCover] = useState<string | null>(null)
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
    const credential = invitation
    try {
      try {
        await loadRoom()
        if (credential && !googleResult) void api(path + '/inspect', { token: credential }).catch(() => {})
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
    void api<{cover: string | null}>('/api/branding').then(result => setWorkspaceCover(result.cover)).catch(() => {})
  }, [])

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
      catch { /* The invitation can be entered again if storage is unavailable. */ }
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

  async function open(event: FormEvent) {
    event.preventDefault()
    const value = address.trim()
    try {
      const url = new URL(value)
      const localAlias = loopback(location.hostname) && loopback(url.hostname) && url.port === location.port && url.protocol === location.protocol
      if ((!localAlias && url.origin !== location.origin) || !route.test(url.pathname) || !url.hash) {
        setError(accessNotice('invalid_invite'))
        return
      }
      location.assign(url.pathname + url.search + url.hash)
      return
    } catch { /* Plain-text invitation codes are resolved below. */ }
    const inviteCode = value.replace(/[\s-]/g, '').toUpperCase()
    if (!/^[2-9A-HJ-NP-Z]{16}$/.test(inviteCode)) {
      setError(accessNotice('invalid_invite'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await api<{ id: string }>('/api/rooms/resolve', { code: inviteCode })
      const destination = '/listen/' + result.id
      if (!route.test(destination)) throw new ApiError(404, 'share_unavailable')
      history.pushState({ openwavesInvite: { id: result.id, token: inviteCode, expires: Date.now() + 15 * 60_000 } }, '', destination)
      location.reload()
    } catch (error) { setError(errorNotice(error)); setBusy(false) }
  }

  function recordGrant(trackId: string, grantId: string, remaining: number | null) {
    setRoom((current) => current && ({
      ...current,
      remaining: current.remaining === null || remaining === null ? remaining : Math.min(current.remaining, remaining),
      tracks: current.tracks.map((item) => item.id === trackId ? { ...item, grantId } : item),
    }))
  }
  return <div className="shell">
    <header className="site-header">
      <div className="brand">{brand.artist}</div>
      <div className="header-actions">
        {room ? <button className="text-button" onClick={logout} disabled={busy}><Icon name="exit" size={15}/> Sair</button>
          : id && <a className="text-button" href="/">Voltar</a>}
      </div>
    </header>
    <main className={'room-layout ' + (room ? 'listening' : 'entry')}>
      <Cover custom={track?.cover ?? room?.cover ?? workspaceCover}/>
      <div className="content">
        {room ? <>
          {track ? <Player key={track.id} track={track} path={path} allowSeek={room.allowSeek} remaining={room.remaining}
            index={selected} trackCount={room.tracks.length} volume={volume} muted={muted}
            onVolume={(value) => { setVolume(value); setMuted(false) }}
            onMute={() => { if (volume === 0) { setVolume(.85); setMuted(false) } else setMuted(!muted) }}
            onNavigate={(action) => { selectionFocus.current = action; setSelected(selected + (action === 'next' ? 1 : -1)) }}
            onGrant={recordGrant}/> :
            <section className="gate">
              <h1>Compartilhamento privado</h1>
              <p>Nenhuma faixa está disponível neste convite.</p>
            </section>}
          {room.tracks.length > 1 && <section className="tracks" aria-labelledby="tracks-heading">
            <div className="list-heading"><h2 id="tracks-heading">Faixas</h2></div>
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
          <h1 id="room-heading">{info ? gateTitles[info.mode] : id ? 'Convite' : 'Compartilhamento privado'}</h1>
          {!id ? <form className="invite-form" onSubmit={open} noValidate>
            <label htmlFor="invite">Link ou código do convite</label>
            <div className="inputbox">
              <Icon name="link" size={16}/>
              <input id="invite" type="text" autoCapitalize="none" autoComplete="off" spellCheck={false}
                value={address} onChange={(event) => setAddress(event.target.value)} required maxLength={2048} disabled={busy}/>
            </div>
            <button className="primary" type="submit" disabled={busy}>{busy ? 'Abrindo…' : 'Abrir convite'} <Icon name="arrow" size={16}/></button>
          </form> : info ? <div className="gate-method">
            {info.mode === 'email' && sent && <p role="status">Código enviado. Ele vale por 10 minutos.</p>}
            {info.mode === 'google' && <p>Use a conta do e-mail que recebeu o convite.</p>}
            {info.mode === 'google' ? <button type="button" className="google-button" disabled={busy} onClick={google}>
              <GoogleIcon/>{busy ? 'Abrindo Google…' : 'Entrar com Google'}
            </button> : info.mode === 'email' && !sent ? <button type="button" className="primary" disabled={busy} onClick={email}>
              {busy ? 'Enviando…' : 'Enviar código'} <Icon name="arrow" size={16}/>
            </button> : <form onSubmit={unlock}>
              {info.mode !== 'link' && <>
                <label htmlFor="code">{info.mode === 'code' ? 'Código fixo' : 'Código do e-mail'}</label>
                <input id="code" type={info.mode === 'code' ? 'password' : 'text'} autoComplete="one-time-code"
                  inputMode={info.mode === 'email' ? 'numeric' : undefined}
                  required maxLength={info.mode === 'email' ? 8 : 128}
                  value={code} onChange={(event) => setCode(event.target.value)}/>
              </>}
              <div className="gate-actions">
                <button className="primary" disabled={busy}>{busy ? 'Confirmando…' : info.mode === 'link' ? 'Entrar' : 'Confirmar código'} <Icon name="arrow" size={16}/></button>
                {info.mode === 'email' && <button type="button" className="text-button" onClick={email} disabled={busy}>Reenviar código</button>}
              </div>
            </form>}
          </div> : busy ? <p className="gate-loading" role="status"><i aria-hidden="true"/> Conferindo seu convite…</p> : null}
          {error && <Notice notice={error}/>}
          {id && !info && !busy && invitation && <div className="gate-actions">
            <button type="button" className="primary" onClick={enter}>Tentar novamente <Icon name="retry" size={16}/></button>
          </div>}
          {!busy && (!info || error) && <div className="invite-help">
            <p>Sem o convite? Peça o link ou o código a quem enviou.</p>
          </div>}
          <details className="access-privacy">
            <summary>Dados de acesso</summary>
            <p>O Studio registra entradas, autorizações de reprodução e sinais de abuso. Confira o <a href="/privacidade" target="_blank" rel="noopener">aviso de privacidade</a>.</p>
          </details>
        </section>}
      </div>
      {room && <Details access={room}/>}
    </main>
    <footer className="legal-footer"><LegalLinks newTab={!!id}/></footer>
  </div>
}

createRoot(document.getElementById('root')!).render(documentPage ? <LegalPage page={documentPage}/> : <App/>)
