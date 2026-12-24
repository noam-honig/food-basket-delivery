const MAPS_LOAD_TIMEOUT_MS = 8000

type MapsWindow = Window & { initMap?: () => void }

function mapsReady(): boolean {
  const mapsHost = globalThis as { google?: { maps?: unknown } }
  return mapsHost.google?.maps != null
}

export function loadGoogleMaps(key: string): Promise<void> {
  if (mapsReady()) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      console.error('Google Maps load timed out')
      resolve()
    }, MAPS_LOAD_TIMEOUT_MS)
    const done = () => {
      clearTimeout(timer)
      resolve()
    }
    const mapsWindow = window as MapsWindow
    mapsWindow.initMap = done
    const script = document.createElement('script')
    script.async = true
    script.src =
      'https://maps.googleapis.com/maps/api/js?key=' +
      encodeURIComponent(key) +
      '&language=iw&libraries=places&callback=initMap'
    script.onerror = () => {
      console.error('Google Maps failed to load')
      done()
    }
    document.head.appendChild(script)
  })
}
