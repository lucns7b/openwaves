const key = 'openwaves:privacy:v1'
const lifetime = 180 * 24 * 60 * 60 * 1000

type Preference = { allowed: boolean; expires: number }

function readPreference(): Preference | null {
  try {
    const stored = localStorage.getItem(key)
    const value = JSON.parse(stored || 'null')
    if (typeof value?.allowed === 'boolean' && Number.isFinite(value.expires) && value.expires > Date.now()) {
      return { allowed: value.allowed, expires: value.expires }
    }
    if (stored) localStorage.removeItem(key)
  } catch { /* Storage can be unavailable. */ }
  return null
}

let preference = readPreference()
window.addEventListener('storage', (event) => {
  if (event.key === key || event.key === null) preference = readPreference()
})

export function playbackPreference() {
  if (preference && preference.expires <= Date.now()) preference = readPreference()
  return preference?.allowed ?? null
}

export function savePlaybackPreference(allowed: boolean) {
  const value = { allowed, expires: Date.now() + lifetime }
  try {
    localStorage.setItem(key, JSON.stringify(value))
    preference = value
    return true
  } catch {
    if (!allowed) preference = null
    return false
  }
}
