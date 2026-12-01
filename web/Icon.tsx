const paths = {
  lock:'M6 10h12v10H6z M8.5 10V7a3.5 3.5 0 0 1 7 0v3',
  arrow:'M4 12h15m-6-6 6 6-6 6',
  external:'M6 18 18 6M7 6h11v11',
  volume:'M3 10h4l5-4v12l-5-4H3z M16 9q4 3 0 6 M18 6q7 6 0 12',
  muted:'M3 10h4l5-4v12l-5-4H3z M16 9l6 6m0-6-6 6',
  phones:'M4 17v-6a8 8 0 1 1 16 0v6M4 14h3v6H5a1 1 0 0 1-1-1zm16 0h-3v6h2a1 1 0 0 0 1-1z',
  exit:'M10 4H4v16h6m-1-8h12l-5-5m5 5-5 5',
  link:'m9 15 6-6m-6 3-2 2a3 3 0 0 0 4 4l3-3m1-3 2-2a3 3 0 0 0-4-4l-3 3',
  play:'m8 5 11 7-11 7z', pause:'M8 5v14m8-14v14',
  retry:'M5 10a7 7 0 1 1 1 7M5 5v5h5',
}
export function Icon({name,size=18}:{name:keyof typeof paths;size?:number}){
  return <svg aria-hidden="true" className="icon" width={size} height={size} viewBox="0 0 24 24" fill={name==='play'?'currentColor':'none'} stroke="currentColor" strokeWidth={name==='pause'?3:1.6} strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>
}
