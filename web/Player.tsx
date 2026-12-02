import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import WaveSurfer from 'wavesurfer.js'
import type Hls from 'hls.js'
import { accessNotice, api, clock, errorNotice, type AccessNotice, type Grant, type Track } from './api'
import { Icon } from './Icon'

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
  ready: 'Pronta para ouvir',
  connecting: 'Autorizando reprodução…',
  buffering: 'Carregando áudio…',
  playing: 'Em reprodução',
  paused: 'Em pausa',
  ended: 'Reprodução concluída',
}

export function Player({
  track, path, allowSeek, remaining, index, trackCount, volume, muted,
  onVolume, onMute, onNavigate, onGrant,
}: PlayerProps) {
  const media = useRef<HTMLAudioElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const hover = useRef<HTMLDivElement>(null)
  const hoverTime = useRef<HTMLSpanElement>(null)
  const engine = useRef<Hls | null>(null)
  const live = useRef(false)
  const requesting = useRef(false)
  const grant = useRef(track.grantId)
  const source = useRef('')
  const nativeResume = useRef(0)
  const playbackAttempt = useRef(0)
  const [phase, setPhase] = useState<Playback>(() => track.grantId && saved(track.grantId) === -1 ? 'ended' : 'ready')
  const [position, setPosition] = useState(phase === 'ended' ? track.duration : 0)
  const [seekReady, setSeekReady] = useState(false)
  const [message, setMessage] = useState<AccessNotice | null>(null)
  const ended = phase === 'ended'
  const canPlay = remaining !== 0 || (!!(grant.current ?? track.grantId) && !ended)
  const canSeek = allowSeek && seekReady && !ended
  const maxPosition = Math.max(0, track.duration - .05)

  useEffect(() => {
    live.current = true
    const audio = media.current!
    // Supplied peaks draw immediately against the same media element used for HLS.
    const wave = track.peaks.length && track.duration > 0 ? WaveSurfer.create({
      container: surface.current!,
      media: audio,
      peaks: [track.peaks],
      duration: track.duration,
      height: 'auto',
      barWidth: 2,
      barGap: 1,
      barMinHeight: 2,
      barRadius: 0,
      waveColor: '#4A4A4A',
      progressColor: '#FFFFFF',
      cursorColor: '#FFFFFF',
      cursorWidth: 2,
      interact: false,
      normalize: true,
    }) : null
    wave?.on('error', () => { /* Media events handle playback errors. */ })
    if (grant.current && saved(grant.current) === -1) {
      wave?.once('ready', () => wave.getRenderer().renderProgress(1))
    }
    return () => {
      live.current = false
      engine.current?.destroy()
      engine.current = null
      wave?.destroy()
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }
  }, [track.id, track.duration, track.peaks])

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
    const problem = accessNotice(kind === 'connection_failed' || !navigator.onLine ? 'connection_failed' : 'media_unavailable')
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
      const HlsEngine = supportsNative ? null : (await import('hls.js')).default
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
  }

  function handleSeekKey(event: KeyboardEvent<HTMLInputElement>) {
    const current = media.current?.currentTime ?? position
    let target
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowUp': target = current + 5; break
      case 'ArrowLeft':
      case 'ArrowDown': target = current - 5; break
      case 'PageUp': target = current + track.duration / 10; break
      case 'PageDown': target = current - track.duration / 10; break
      case 'Home': target = 0; break
      case 'End': target = maxPosition; break
      default: return
    }
    event.preventDefault()
    seek(target)
  }

  function showHover(event: PointerEvent<HTMLDivElement>) {
    if (!allowSeek || event.pointerType === 'touch' || !hover.current || !hoverTime.current) return
    const { left, width } = event.currentTarget.getBoundingClientRect()
    const fraction = Math.max(0, Math.min(1, (event.clientX - left) / width))
    hover.current.hidden = false
    hover.current.style.left = fraction * 100 + '%'
    hover.current.dataset.edge = fraction < .09 ? 'start' : fraction > .91 ? 'end' : ''
    hoverTime.current.textContent = clock(fraction * track.duration)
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
    if (grant.current && audio.currentTime > 0 && !audio.ended) save(grant.current, audio.currentTime)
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
    <div className="player-meta">
      <span className="eyebrow">Faixa {String(index + 1).padStart(2, '0')} <span aria-hidden="true">/</span> {String(trackCount).padStart(2, '0')}</span>
      <span className="playback-status" data-phase={phase} role="status">
        {feedback[phase] && <><i aria-hidden="true"/>{feedback[phase]}</>}
      </span>
    </div>
    <h1 id="track-heading" tabIndex={-1}>{track.title}</h1>
    <p className="track-version">{track.version}</p>
    {track.description && <p className="description">{track.description}</p>}

    <audio ref={media} preload="none"
      onLoadedMetadata={loadMetadata}
      onPlaying={() => setPhase('playing')}
      onWaiting={() => { if (!media.current?.paused && source.current) setPhase('buffering') }}
      onPause={() => {
        if (!media.current?.ended && source.current) {
          setPhase((current) => current === 'connecting' || current === 'failed' ? current : 'paused')
        }
      }}
      onTimeUpdate={updatePosition}
      onEnded={complete}
      onError={() => { if (source.current) streamError(undefined, media.current?.error?.code === 2 ? 'connection_failed' : undefined) }}
    />

    <div className="wave" data-phase={phase}>
      <div className="wave-plot" onPointerMove={showHover}
        onPointerLeave={() => { if (hover.current) hover.current.hidden = true }}>
        <div className="wave-render" ref={surface} aria-hidden="true"/>
        {!track.peaks.length && <p className="no-wave">Waveform indisponível</p>}
        <div className="wave-hover" ref={hover} hidden aria-hidden="true"><span ref={hoverTime}/></div>
        {allowSeek && <input className="seek-range" aria-label="Posição na faixa" aria-describedby="seek-note"
          aria-valuetext={clock(position) + ' de ' + clock(track.duration)}
          type="range" min={0} max={maxPosition} step={.01} disabled={!canSeek} value={Math.min(maxPosition, position)}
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
        <button type="button" className="icon-button" id="previous-track" onClick={() => onNavigate('previous')}
          disabled={index === 0} aria-label="Faixa anterior" title="Faixa anterior"><Icon name="previous"/></button>
        <button type="button" className="primary play-button" onClick={toggle} disabled={phase === 'connecting' || !canPlay}>
          <Icon name={active ? 'pause' : ended ? 'retry' : 'play'}/>{action}
        </button>
        <button type="button" className="icon-button" id="next-track" onClick={() => onNavigate('next')}
          disabled={index + 1 >= trackCount} aria-label="Próxima faixa" title="Próxima faixa"><Icon name="next"/></button>
      </div>
      <div className="times" aria-label={'Tempo ' + clock(position) + ' de ' + clock(track.duration)}>
        <time>{clock(position)}</time><span aria-hidden="true">/</span><time>{clock(track.duration)}</time>
      </div>
      <div className="volume" role="group" aria-label="Controles de volume">
        <button type="button" className="icon-button" onClick={onMute} aria-label={muted || volume === 0 ? 'Ativar som' : 'Silenciar'}
          title={muted || volume === 0 ? 'Ativar som' : 'Silenciar'}><Icon name={muted || volume === 0 ? 'muted' : 'volume'}/></button>
        <input aria-label="Volume" type="range" min="0" max="1" step=".01" value={muted ? 0 : volume}
          onChange={(event) => onVolume(event.currentTarget.valueAsNumber)}/>
      </div>
    </div>

    <p className="seek-note" id="seek-note">{allowSeek ?
      canSeek ? 'Clique ou arraste na waveform para buscar · setas avançam ou voltam 5 s.' : 'A busca fica disponível após iniciar a reprodução.' :
      'Este convite permite ouvir a faixa em sequência.'}</p>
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
