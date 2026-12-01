export const brand = { app: 'OpenWaves', artist: 'SUNSE7', collection: 'Private Listening Room', cover: '/room.webp' }
export const localStudio = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
  ? `http://${location.hostname}:8765`
  : null
