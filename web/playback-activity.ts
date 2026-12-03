type ActivityAction = 'play_click' | 'pause_click' | 'progress'

const heartbeatMs = 15_000
const maxReportSeconds = 30

export function trackPlaybackActivity(audio: HTMLAudioElement, endpoint: string, allowed: () => boolean) {
  let grantId: string | null = null
  let unreportedMs = 0
  let previous: { now: number; position: number } | null = null

  function canMeasure() {
    if (allowed()) return true
    unreportedMs = 0
    previous = null
    return false
  }

  function sample() {
    if (!canMeasure()) return
    if (!previous) { start(); return }
    const now = performance.now()
    const position = audio.currentTime
    if (!audio.seeking && audio.playbackRate > 0) {
      const playedMs = (position - previous.position) * 1000 / audio.playbackRate
      // Compare the media clock with real time so a jump cannot inflate listening time.
      unreportedMs += Math.max(0, Math.min(playedMs, now - previous.now))
    }
    previous = { now, position }
  }

  function report(action: ActivityAction) {
    if (!canMeasure() || !grantId) return
    const seconds = Math.floor(unreportedMs / 1000)
    if (action === 'progress' && seconds === 0) return
    unreportedMs -= seconds * 1000
    void fetch(endpoint, {
      method: 'POST',
      credentials: 'same-origin',
      mode: 'same-origin',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'X-OpenWaves-Playback-Metrics': 'enabled' },
      body: JSON.stringify({
        grantId, action,
        ...(seconds > 0 ? { listenedSeconds: Math.min(seconds, maxReportSeconds) } : {}),
      }),
      keepalive: true,
    }).catch(() => {})
  }

  function start() {
    if (canMeasure() && grantId && !previous && !audio.paused && !audio.ended && !audio.seeking) {
      previous = { now: performance.now(), position: audio.currentTime }
    }
  }

  function stop() {
    sample()
    previous = null
  }

  function flush() {
    sample()
    report('progress')
  }

  function finish() {
    stop()
    report('progress')
  }

  function tick() {
    sample()
    if (unreportedMs >= heartbeatMs) report('progress')
  }

  function seekStart() {
    // The media position can already have changed when this event is dispatched.
    previous = null
  }

  function seekEnd() {
    if (audio.readyState >= audio.HAVE_FUTURE_DATA) start()
  }

  const listeners = {
    playing: start, waiting: stop, seeking: seekStart, seeked: seekEnd,
    timeupdate: tick, pause: finish, ended: finish, error: finish,
  }
  for (const [event, handler] of Object.entries(listeners)) audio.addEventListener(event, handler)

  return {
    playClick(id: string) {
      if (grantId !== id) {
        finish()
        unreportedMs = 0
        grantId = id
      }
      report('play_click')
    },
    pauseClick() {
      stop()
      report('pause_click')
    },
    flush,
    dispose() {
      finish()
      for (const [event, handler] of Object.entries(listeners)) audio.removeEventListener(event, handler)
    },
  }
}
