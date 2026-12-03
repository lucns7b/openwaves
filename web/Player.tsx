import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type Hls from 'hls.js'
import { accessNotice, api, clock, errorNotice, type AccessNotice, type Grant, type Track } from './api'
import { Icon } from './Icon'
import { trackPlaybackActivity } from './playback-activity'
import { playbackPreference } from './privacy-preferences'
import { keyboardPosition, mountWaveform } from '../studio/static/player-shared.mjs'
import '../studio/static/player-shared.css'

type Playback = 'ready' | 'connecting' | 'buffering' | 'playing' | 'paused' | 'ended' | 'failed'
type Direction = 'previous' | 'next'

interface PlayerProps {
  track: Track
  path: string
  allowSeek: boolean
  remaining: number | null
  index: number
  trackCount: number
  volume: number
  muted: boolean
  onVolume: (value: number) => void
  onMute: () => void
  onNavigate: (direction: Direction) => void
  onGrant: (trackId: string, grantId: string, remaining: number | null) => void
}

function storageKey(id: string) {
  return 'openwaves:position:' + id
}

const positionFallback = new Map<string, number>()

function saved(id: string) {
  const fallback = positionFallback.get(id)
  if (fallback !== undefined) return fallback
  try { return Number(sessionStorage.getItem(storageKey(id))) || 0 } catch { return 0 }
}

function save(id: string, value: number) {
  try {
    sessionStorage.setItem(storageKey(id), String(value))
    positionFallback.delete(id)
  } catch {
    // A completed grant still requires explicit replay authorization when storage is blocked.
    positionFallback.set(id, value)
  }
}

function timeMarks(duration: number) {
  const steps = [1, 2, 5, 10, 15, 20, 30, 60, 90, 120, 180, 300, 600, 900, 1800, 3600]
  const interval = steps.find((step) => step >= duration / 5) ?? Math.ceil(duration / 18000) * 3600
  const marks = [0]
  for (let second = interval; second <= duration * .86; second += interval) marks.push(second)
  if (duration > 0) marks.push(duration)
  return marks
}

const feedback: Readonly<Partial<Record<Playback, string>>> = {
  connecting: 'Autorizando reprodução…',
  buffering: 'Carregando áudio…',
}

export function Player({
  track, path, allowSeek, remaining, index, trackCount, volume, muted,
  onVolume, onMute, onNavigate, onGrant,
}: PlayerProps) {
  const media = useRef<HTMLAudioElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const waveform = useRef<ReturnType<typeof mountWaveform>>(null)
  const hover = useRef<HTMLDivElement>(null)
  const hoverTime = useRef<HTMLSpanElement>(null)
  const scrubPointer = useRef<number | null>(null)
  const engine = useRef<Hls | null>(null)
  const live = useRef(false)
  const requesting = useRef(false)
  const grant = useRef(track.grantId)
  const source = useRef('')
  const nativeResume = useRef(0)
  const lastPositionWrite = useRef(0)
  const playbackAttempt = useRef(0)
  const activity = useRef<ReturnType<typeof trackPlaybackActivity>>(null)
  const [phase, setPhase] = useState<Playback>(() => track.grantId && saved(track.grantId) === -1 ? 'ended' : 'ready')
  const [position, setPosition] = useState(phase === 'ended' ? track.duration : 0)
  const [seekReady, setSeekReady] = useState(false)
  const [message, setMessage] = useState<AccessNotice | null>(null)
  const ended = phase === 'ended'
  const canPlay = remaining !== 0 || (!!(grant.current ?? track.grantId) && !ended)
  const canSeek = allowSeek && seekReady && !ended
  const maxPosition = Math.max(0, track.duration - .05)

  useEffect(() => {
    const wave = mountWaveform(surface.current!, track.peaks)
    waveform.current = wave
    return () => { wave?.destroy(); waveform.current = null }
  }, [track.peaks])

  useEffect(() => {
    waveform.current?.setProgress(position / track.duration)
  }, [position, track.duration, track.peaks])

  useEffect(() => {
    live.current = true
    const audio = media.current!
    const playbackActivity = trackPlaybackActivity(audio, path + '/tracks/' + track.id + '/activity', () => playbackPreference() === true)
    activity.current = playbackActivity
    const flush = () => {
      const id = grant.current
      if (id && source.current && audio.currentTime > 0 && !audio.ended && saved(id) !== -1) {
        save(id, audio.currentTime)
      }
    }
    const pageHide = () => {
      flush()
      playbackActivity.flush()
    }
    const visibilityChanged = () => {
      if (document.visibilityState === 'hidden') playbackActivity.flush()
    }
    window.addEventListener('pagehide', pageHide)
    document.addEventListener('visibilitychange', visibilityChanged)
    return () => {
      flush()
      window.removeEventListener('pagehide', pageHide)
      document.removeEventListener('visibilitychange', visibilityChanged)
      playbackActivity.dispose()
      activity.current = null
      live.current = false
      engine.current?.destroy()
      engine.current = null
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }
  }, [path, track.id])

  useEffect(() => {
    if (!media.current) return
    media.current.volume = volume
    media.current.muted = muted
  }, [volume, muted])

  function streamError(status?: number, kind?: string) {
    const currentAttempt = ++playbackAttempt.current
    source.current = ''
    media.current?.pause()
    setSeekReady(false)
    setPhase('failed')
    const problem = accessNotice(status === 429 ? 'stream_budget_reached' :
      kind === 'connection_failed' || !navigator.onLine ? 'connection_failed' : 'media_unavailable')
    setMessage(problem)
    if (status !== 401 && status !== 403) return
    // The streaming route intentionally discloses little. Recheck the room for access feedback.
    void api(path).catch((error) => {
      if (live.current && playbackAttempt.current === currentAttempt) setMessage(errorNotice(error))
    })
  }

  async function toggle() {
    const audio = media.current
    if (!audio || requesting.current) return
    if (!audio.paused && !audio.ended) {
      playbackAttempt.current += 1
      activity.current?.pauseClick()
      audio.pause()
      setPhase('paused')
      return
    }

    requesting.current = true
    const attempt = ++playbackAttempt.current
    setPhase('connecting')
    setMessage(null)
    try {
      const supportsNative = !!audio.canPlayType('application/vnd.apple.mpegurl')
      const HlsEngine = supportsNative ? null : (await import('hls.js/light')).default
      if (!live.current) return
      if (!supportsNative && !HlsEngine?.isSupported()) {
        setMessage(accessNotice('unsupported_audio'))
        setPhase('failed')
        return
      }
      const previousGrant = grant.current ?? track.grantId
      const replay = !!previousGrant && saved(previousGrant) === -1
      const auth = await api<Grant>(path + '/tracks/' + track.id + '/play', replay ? { replayOf: previousGrant } : {})
      onGrant(track.id, auth.grantId, auth.remaining)
      if (!live.current) return
      grant.current = auth.grantId
      activity.current?.playClick(auth.grantId)
      lastPositionWrite.current = 0

      const manifest = new URL(auth.manifest, location.origin)
      if (manifest.origin !== location.origin) throw new Error('Origem de mídia inválida')

      if (source.current !== manifest.href || audio.error || replay) {
        engine.current?.destroy()
        engine.current = null
        setSeekReady(false)
        const start = replay ? 0 : Math.min(maxPosition, Math.max(0, saved(auth.grantId)))
        if (replay) save(auth.grantId, 0)
        setPosition(start)
        source.current = manifest.href
        if (!HlsEngine) {
          nativeResume.current = start
          audio.src = manifest.href
        } else {
          const hls = new HlsEngine({
            enableWorker: false, startPosition: start,
            maxBufferLength: 18, backBufferLength: 12,
          })
          engine.current = hls
          hls.on(HlsEngine.Events.ERROR, (_event, data) => {
            if (!data.fatal || engine.current !== hls || !live.current) return
            streamError(data.response?.code, data.type === HlsEngine.ErrorTypes.NETWORK_ERROR && !data.response?.code ? 'connection_failed' : undefined)
          })
          hls.loadSource(manifest.href)
          hls.attachMedia(audio)
        }
      }
      setPhase('buffering')
      const play = audio.play()
      requesting.current = false
      await play
    } catch (error) {
      if (!live.current || playbackAttempt.current !== attempt) return
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        setMessage(accessNotice('playback_blocked'))
      } else if (error instanceof DOMException && error.name === 'NotSupportedError') {
        setMessage(accessNotice('media_unavailable'))
      } else {
        setMessage(errorNotice(error))
      }
      setPhase(replayPending() ? 'ended' : 'failed')
    } finally {
      if (playbackAttempt.current === attempt) requesting.current = false
    }
  }

  function replayPending() {
    return !!grant.current && saved(grant.current) === -1
  }

  function seek(time: number) {
    const audio = media.current
    if (!canSeek || !audio) return
    const next = Math.max(0, Math.min(maxPosition, time))
    audio.currentTime = next
    setPosition(next)
    if (grant.current) save(grant.current, next)
    lastPositionWrite.current = performance.now()
  }

  function handleSeekKey(event: KeyboardEvent<HTMLInputElement>) {
    const current = media.current?.currentTime ?? position
    const target = keyboardPosition(event.key, current, track.duration)
    if (target === undefined) return
    event.preventDefault()
    seek(target)
  }

  function pointerFraction(clientX: number) {
    const plot = surface.current?.parentElement
    if (!plot) return 0
    const { left, width } = plot.getBoundingClientRect()
    return width > 0 ? Math.max(0, Math.min(1, (clientX - left) / width)) : 0
  }

  function showHover(event: PointerEvent<HTMLElement>) {
    if (!canSeek || (event.pointerType === 'touch' && scrubPointer.current === null) || !hover.current || !hoverTime.current) return
    const fraction = pointerFraction(event.clientX)
    hover.current.hidden = false
    hover.current.style.left = fraction * 100 + '%'
    hover.current.dataset.edge = fraction < .09 ? 'start' : fraction > .91 ? 'end' : ''
    hoverTime.current.textContent = clock(fraction * track.duration)
  }

  function finishScrub(event: PointerEvent<HTMLInputElement>, commit: boolean) {
    if (event.pointerId !== scrubPointer.current) return
    scrubPointer.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    if (hover.current) hover.current.hidden = true
    if (commit) seek(pointerFraction(event.clientX) * track.duration)
  }

  function loadMetadata() {
    const audio = media.current
    if (!audio || !source.current) return
    if (nativeResume.current > 0) {
      audio.currentTime = nativeResume.current
      nativeResume.current = 0
    }
    setSeekReady(true)
  }

  function updatePosition() {
    const audio = media.current
    if (!audio) return
    setPosition(audio.currentTime)
    const now = performance.now()
    if (grant.current && source.current && audio.currentTime > 0 && !audio.ended && now - lastPositionWrite.current >= 1000) {
      save(grant.current, audio.currentTime)
      lastPositionWrite.current = now
    }
  }

  function complete() {
    setPhase('ended')
    setPosition(track.duration)
    if (grant.current) save(grant.current, -1)
  }

  const active = phase === 'playing' || (phase === 'buffering' && !media.current?.paused)
  const action = phase === 'connecting' ? 'Conectando…' : active ? 'Pausar' : ended ? 'Reproduzir de novo' :
    phase === 'paused' || position > 0 ? 'Retomar' : 'Reproduzir'

  return <section aria-label="Player" className="player">
    <h1 id="track-heading" tabIndex={-1}>{track.title}</h1>
    <p className="track-version">{track.version}</p>
    {track.description && <p className="description">{track.description}</p>}

    <audio ref={media} preload="none"
      onLoadedMetadata={loadMetadata}
      onPlaying={() => setPhase('playing')}
      onWaiting={() => { if (!media.current?.paused && source.current) setPhase('buffering') }}
      onPause={() => {
        const audio = media.current
        if (audio && !audio.ended && source.current) {
          if (grant.current && audio.currentTime > 0 && saved(grant.current) !== -1) save(grant.current, audio.currentTime)
          setPhase((current) => current === 'connecting' || current === 'failed' ? current : 'paused')
        }
      }}
      onTimeUpdate={updatePosition}
      onEnded={complete}
      onError={() => { if (source.current) streamError(undefined, media.current?.error?.code === 2 ? 'connection_failed' : undefined) }}
    />

    <div className="wave transport-wave" data-phase={phase}>
      <div className="wave-plot" onPointerMove={showHover}
        onPointerLeave={() => { if (scrubPointer.current === null && hover.current) hover.current.hidden = true }}>
        <div className="wave-render" ref={surface} aria-hidden="true"/>
        {!track.peaks.length && <p className="no-wave">Waveform indisponível</p>}
        <div className="wave-hover" ref={hover} hidden aria-hidden="true"><span ref={hoverTime}/></div>
        {allowSeek && <input className="seek-range" aria-label="Posição na faixa"
          aria-valuetext={clock(position) + ' de ' + clock(track.duration)}
          type="range" min={0} max={maxPosition} step={.01} disabled={!canSeek} value={Math.min(maxPosition, position)}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0 || !canSeek) return
            event.preventDefault()
            event.currentTarget.focus({ preventScroll: true })
            event.currentTarget.setPointerCapture(event.pointerId)
            scrubPointer.current = event.pointerId
            showHover(event)
          }}
          onPointerUp={(event) => finishScrub(event, true)}
          onPointerCancel={(event) => finishScrub(event, false)}
          onLostPointerCapture={(event) => finishScrub(event, false)}
          onKeyDown={handleSeekKey} onChange={(event) => seek(event.currentTarget.valueAsNumber)}/>}
      </div>
      <div className="wave-ruler" aria-hidden="true">
        {timeMarks(track.duration).map((second, mark) =>
          <span key={second} className={mark === 0 ? 'first' : second === track.duration ? 'last' : ''}
            style={{ left: (track.duration > 0 ? second / track.duration * 100 : 0) + '%' }}>{clock(second)}</span>)}
      </div>
    </div>

    <div className="player-controls">
      <div className="transport" aria-label="Controles de reprodução" role="group">
        {trackCount > 1 && <button type="button" className="icon-button" id="previous-track" onClick={() => onNavigate('previous')}
          disabled={index === 0} aria-label="Faixa anterior" title="Faixa anterior"><Icon name="previous"/></button>}
        <button type="button" className="primary play-button transport-play" onClick={toggle} disabled={phase === 'connecting' || !canPlay}>
          <Icon name={active ? 'pause' : 'play'}/>{action}
        </button>
        {trackCount > 1 && <button type="button" className="icon-button" id="next-track" onClick={() => onNavigate('next')}
          disabled={index + 1 >= trackCount} aria-label="Próxima faixa" title="Próxima faixa"><Icon name="next"/></button>}
      </div>
      <div className="times" aria-label={'Tempo ' + clock(position) + ' de ' + clock(track.duration)}>
        <time>{clock(position)}</time><span aria-hidden="true">/</span><time>{clock(track.duration)}</time>
      </div>
      <div className="transport-volume" role="group" aria-label="Controles de volume">
        <button type="button" className="transport-mute" onClick={onMute} aria-label={muted || volume === 0 ? 'Ativar som' : 'Silenciar'}
          title={muted || volume === 0 ? 'Ativar som' : 'Silenciar'}><Icon name={muted || volume === 0 ? 'muted' : 'volume'}/></button>
        <input aria-label="Volume" type="range" min="0" max="1" step=".01" value={muted ? 0 : volume}
          onChange={(event) => onVolume(event.currentTarget.valueAsNumber)}/>
      </div>
    </div>

    <div role="status" className="seek-note" hidden={!feedback[phase]}>{feedback[phase]}</div>
    {ended && canPlay && remaining !== null && <p className="seek-note">Ouvir de novo usa mais uma reprodução.</p>}
    {!canPlay && !message && <PlaybackNotice notice={accessNotice('play_limit')}/>}
    {message && <PlaybackNotice notice={message} alert/>}
  </section>
}

function PlaybackNotice({ notice, alert = false }: { notice: AccessNotice; alert?: boolean }) {
  return <div className="notice" role={alert ? 'alert' : 'status'}>
    <strong>{notice.title}</strong>
    <p>{notice.detail}</p>
  </div>
}
