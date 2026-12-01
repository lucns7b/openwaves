const paths = {
  lock: 'M6 10h12v10H6z M8.5 10V7a3.5 3.5 0 0 1 7 0v3',
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  volume: 'M3 10h4l5-4v12l-5-4H3z M16 9q4 3 0 6 M18 6q7 6 0 12',
  muted: 'M3 10h4l5-4v12l-5-4H3z M16 9l6 6m0-6-6 6',
  phones: 'M4 17v-6a8 8 0 1 1 16 0v6M4 14h3v6H5a1 1 0 0 1-1-1zm16 0h-3v6h2a1 1 0 0 0 1-1z',
  exit: 'M10 4H4v16h6m-1-8h12l-5-5m5 5-5 5',
  link: 'm9 15 6-6m-6 3-2 2a3 3 0 0 0 4 4l3-3m1-3 2-2a3 3 0 0 0-4-4l-3 3',
  play: 'm8 5 11 7-11 7z',
  pause: 'M8 5v14m8-14v14',
  retry: 'M5 10a7 7 0 1 1 1 7M5 5v5h5',
  previous: 'M5 5v14m13-13-9 6 9 6z',
  next: 'M19 5v14M6 6l9 6-9 6z',
}

export function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return <svg aria-hidden="true" className="icon" width={size} height={size} viewBox="0 0 24 24"
    fill={name === 'play' ? 'currentColor' : 'none'} stroke="currentColor"
    strokeWidth={name === 'pause' ? 3 : 1.6} strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]}/>
  </svg>
}

export function GoogleIcon() {
  return <svg aria-hidden="true" className="icon" width="18" height="18" viewBox="0 0 48 48">
    <path fill="#4285F4" d="M43.61 24.46c0-1.36-.12-2.66-.35-3.92H24v7.42h11a9.4 9.4 0 0 1-4.08 6.17v5h6.59c3.83-3.53 6.1-8.72 6.1-14.67z"/>
    <path fill="#34A853" d="M24 44c5.4 0 9.92-1.79 13.51-4.87l-6.59-5C29.1 35.33 26.77 36 24 36c-5.23 0-9.66-3.53-11.24-8.27H5.95v5.15A20 20 0 0 0 24 44z"/>
    <path fill="#FBBC05" d="M12.76 27.73A12.02 12.02 0 0 1 12 24c0-1.3.23-2.55.64-3.73v-5.15H5.95a20 20 0 0 0 0 17.76z"/>
    <path fill="#EA4335" d="M24 12c2.94 0 5.58 1.01 7.66 3l5.75-5.75C33.93 6 29.4 4 24 4A20 20 0 0 0 5.95 15.12l6.69 5.15C14.22 15.53 18.77 12 24 12z"/>
  </svg>
}
