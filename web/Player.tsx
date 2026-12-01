import { useEffect, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import type Hls from 'hls.js'
import { api, clock, errorText, type Grant, type Track } from './api'
import { Icon } from './Icon'

function saved(key:string) {
  try { return Number(sessionStorage.getItem(key)) || 0 } catch { return 0 }
}
function save(key:string,value:number) {
  try { sessionStorage.setItem(key,String(value)) } catch { /* Storage can be disabled. */ }
}

export function Player({track,path,allowSeek,remaining,onGrant}:{track:Track;path:string;allowSeek:boolean;remaining:number|null;onGrant:(id:string,remaining:number|null)=>void}) {
  const media = useRef<HTMLAudioElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const engine = useRef<Hls|null>(null)
  const live = useRef(false)
  const locked = useRef(false)
  const grant = useRef<string|null>(track.grantId)
  const source = useRef('')
  const storageKey = (id:string) => 'openwaves:position:'+id
  const [playing,setPlaying] = useState(false)
  const [loading,setLoading] = useState(false)
  const [position,setPosition] = useState(0)
  const [volume,setVolume] = useState(0.85)
  const [ended,setEnded] = useState(!!track.grantId && saved(storageKey(track.grantId)) === -1)
  const [message,setMessage] = useState('')
  useEffect(()=>{
    live.current=true
    const audio = media.current!
    const wave = WaveSurfer.create({container:surface.current!, media:audio, peaks:[track.peaks],duration:track.duration,
      height:82, barWidth:2, barGap:2, barRadius:1, waveColor:'#555751', progressColor:'#eff0e8',
      cursorWidth:0, interact:allowSeek, normalize:true})
    wave.on('error',()=>{ /* Native media and HLS report playback errors below. */ })
    return ()=>{live.current=false; engine.current?.destroy(); engine.current=null; wave.destroy(); audio.pause(); audio.removeAttribute('src');audio.load()}
  },[track.id,allowSeek])
  useEffect(()=>{if(media.current) media.current.volume=volume},[volume])

  async function toggle(){
    const audio = media.current
    if (!audio || locked.current) return
    if (!audio.paused && !ended) {audio.pause(); return}
    locked.current=true; setLoading(true); setMessage('')
    try {
      const supportsNative = !!audio.canPlayType('application/vnd.apple.mpegurl')
      const HlsEngine = supportsNative ? null : (await import('hls.js')).default
      if (!supportsNative && !HlsEngine?.isSupported()) {
        setMessage('Seu navegador não oferece suporte a este áudio. Abra o convite em um navegador atualizado.')
        return
      }
      const auth = await api<Grant>(path+'/tracks/'+track.id+'/play', ended && grant.current ? {replayOf:grant.current} : {})
      if (!live.current) return
      grant.current=auth.grantId
      onGrant(auth.grantId,auth.remaining)
      const manifest = new URL(auth.manifest,location.origin)
      if (manifest.origin!==location.origin) throw new Error('Origem de mídia inválida')
      if (source.current!==manifest.href || audio.error || ended) {
        engine.current?.destroy();engine.current=null
        const start=ended ? 0 : Math.min(track.duration-0.1, Math.max(0,saved(storageKey(auth.grantId))))
        if (ended) save(storageKey(auth.grantId),0)
        setEnded(false)
        if (!HlsEngine) {
          audio.src=manifest.href
          if(start>0) audio.addEventListener('loadedmetadata',()=>{audio.currentTime=start},{once:true})
        } else {
          const hls=new HlsEngine({enableWorker:false,startPosition:start,maxBufferLength:18,backBufferLength:12})
          engine.current=hls
          hls.on(HlsEngine.Events.ERROR,(_event,data)=>{
            if (!data.fatal || !live.current) return
            source.current=''; audio.pause();setMessage('A transmissão foi interrompida. Verifique o acesso e tente retomar.')
          })
          hls.loadSource(manifest.href);hls.attachMedia(audio)
        }
        source.current=manifest.href
      }
      await audio.play()
    } catch(error){if(live.current)setMessage(errorText(error))}
    finally {locked.current=false;if(live.current)setLoading(false)}
  }
  const canPlay=remaining!==0 || (!!grant.current && !ended)
  return <section aria-label="Player" className="player">
    <div className="section-tag"><span className="equalizer" aria-hidden="true">▥</span> FAIXA SELECIONADA</div>
    <h2>{track.title}</h2><div className="track-version">{track.version}</div>
    {track.description && <p className="description">{track.description}</p>}
    <audio ref={media} preload="none" onPlaying={()=>setPlaying(true)} onPause={()=>setPlaying(false)}
      onTimeUpdate={()=>{const t=media.current?.currentTime||0;setPosition(t);if(grant.current&&t>0&&!media.current?.ended)save(storageKey(grant.current),t)}}
      onEnded={()=>{setPlaying(false);setEnded(true);if(grant.current)save(storageKey(grant.current),-1)}}/>
    <div className="wave" ref={surface}/>
    <div className="times"><span>{clock(position)}</span><span>{clock(track.duration)}</span></div>
    <div className="controls">
      <button className="primary" onClick={toggle} disabled={loading||!canPlay}><Icon name={playing?'pause':ended?'retry':'play'}/>{loading?'Conectando…':playing?'Pausar':ended?'Reproduzir de novo':position?'Retomar':'Reproduzir'}</button>
      <div className="volume"><button onClick={()=>setVolume(volume?0:0.85)} aria-label={volume?'Silenciar':'Ativar som'}><Icon name={volume?'volume':'muted'}/></button><input aria-label="Volume" type="range" min="0" max="1" step=".01" value={volume} onChange={e=>setVolume(Number(e.target.value))}/></div>
    </div>
    {allowSeek && source.current && <label className="sr-only focus-within:not-sr-only">Posição na faixa <input type="range" min="0" max={track.duration} value={position} onChange={e=>{if(media.current)media.current.currentTime=Number(e.target.value)}}/></label>}
    {!canPlay && <p role="status" className="notice">As reproduções disponíveis foram utilizadas.</p>}
    {ended && canPlay && remaining!==null && <p className="notice">Reproduzir de novo consome uma autorização.</p>}
    {message && <p role="alert" className="notice">{message}</p>}
  </section>
}
