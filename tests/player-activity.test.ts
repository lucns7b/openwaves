import { afterEach, describe, expect, it, vi } from 'vitest'
import * as playerActivity from '../web/playback-activity'

const endpoint = '/api/rooms/demo/tracks/track/activity'

class AudioFixture extends EventTarget {
  readonly HAVE_FUTURE_DATA = 3
  paused = false
  ended = false
  seeking = false
  readyState = 4
  currentTime = 0
  playbackRate = 1
}

function prepare(allowed = () => true) {
  const audio = new AudioFixture()
  const reports: unknown[] = []
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.stubGlobal('fetch', async (path: string, request: RequestInit) => {
    reports.push({ path, ...request, body: JSON.parse(String(request.body)) })
    return new Response(null, { status: 204 })
  })
  const activity = playerActivity.trackPlaybackActivity(audio as unknown as HTMLAudioElement, endpoint, allowed)
  function mediaEvent(type: string, elapsed: number, position: number) {
    now += elapsed * 1000
    audio.currentTime = position
    audio.dispatchEvent(new Event(type))
  }
  return { activity, audio, mediaEvent, reports }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('listener activity', () => {
  it('does not collect prior listening time or send events after consent is revoked', () => {
    let allowed = false
    const { activity, mediaEvent, reports } = prepare(() => allowed)
    activity.playClick('grant')
    mediaEvent('playing', 0, 0)
    mediaEvent('timeupdate', 25, 25)
    expect(reports).toHaveLength(0)
    allowed = true
    mediaEvent('timeupdate', 10, 35)
    mediaEvent('timeupdate', 3, 38)
    activity.flush()
    expect(reports).toEqual([expect.objectContaining({body:{grantId:'grant',action:'progress',listenedSeconds:3}})])
    allowed = false
    mediaEvent('timeupdate', 15, 53)
    activity.pauseClick()
    activity.dispose()
    expect(reports).toHaveLength(1)
  })
  it('reports button clicks without treating a stall or a seek as listening', () => {
    const { activity, audio, mediaEvent, reports } = prepare()
    activity.playClick('grant')
    mediaEvent('playing', 6, 0)
    mediaEvent('waiting', 4, 4)
    mediaEvent('playing', 30, 4)
    audio.seeking = true
    mediaEvent('seeking', 0, 72)
    audio.seeking = false
    mediaEvent('seeked', 8, 72)
    mediaEvent('timeupdate', 3, 75)
    activity.pauseClick()
    audio.paused = true
    mediaEvent('pause', 0, 75)
    activity.dispose()
    expect(reports).toEqual([
      expect.objectContaining({
        path: endpoint, method: 'POST', credentials: 'same-origin', mode: 'same-origin', redirect: 'error', keepalive: true,
        body: { grantId: 'grant', action: 'play_click' },
      }),
      expect.objectContaining({ body: { grantId: 'grant', action: 'pause_click', listenedSeconds: 7 } }),
    ])
  })

  it('sends bounded progress and flushes only the unsent remainder at the end', () => {
    const { activity, audio, mediaEvent, reports } = prepare()
    activity.playClick('grant')
    mediaEvent('playing', 0, 0)
    mediaEvent('timeupdate', 14, 14)
    expect(reports).toHaveLength(1)
    mediaEvent('timeupdate', 40, 54)
    audio.ended = true
    mediaEvent('ended', 5, 59)
    activity.flush()
    activity.dispose()
    expect(reports).toEqual([
      expect.objectContaining({ body: { grantId: 'grant', action: 'play_click' } }),
      expect.objectContaining({ body: { grantId: 'grant', action: 'progress', listenedSeconds: 30 } }),
      expect.objectContaining({ body: { grantId: 'grant', action: 'progress', listenedSeconds: 5 } }),
    ])
  })
})
