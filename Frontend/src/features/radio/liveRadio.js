import { isHlsUrl, streamFor } from './radioStations.js'

// Los mismos nombres de evento que usa el reproductor de canciones (hooks/usePlayer.js): al sintonizar la radio se
// pausa la canción, y al empezar una canción se apaga la radio. Se repiten aquí para no cargar el reproductor entero.
const PLAY_EVENT = 'yotubei:play'
const PAUSE_EVENT = 'yotubei:pause'
const HLS_MIME = 'application/vnd.apple.mpegurl'
const TUNE_TIMEOUT_MS = 15000

/**
 * Motor de la radio en directo: un único <audio> aparte del de las canciones (sin `crossOrigin`: los flujos son de
 * terceros) y, para los flujos HLS (ROVR), hls.js, que se carga solo al sintonizar uno. Estado observable desde React
 * con `subscribe` y `getState`: `{ stationId, status }` donde status es idle | loading | playing | error.
 */
let state = { stationId: null, status: 'idle' }
const listeners = new Set()
let audio = null
let hls = null
let attempt = 0

function setState(next) {
  state = { ...state, ...next }
  listeners.forEach((listener) => listener())
}

function destroyHls() {
  hls?.destroy()
  hls = null
}

function element() {
  if (audio) return audio
  audio = new Audio()
  audio.preload = 'none'
  audio.addEventListener('playing', () => { if (state.stationId) setState({ status: 'playing' }) })
  audio.addEventListener('waiting', () => { if (state.stationId && state.status === 'playing') setState({ status: 'loading' }) })
  audio.addEventListener('error', () => { if (state.stationId) setState({ status: 'error' }) })
  // Pausada desde fuera (teclas multimedia, otro programa): la radio en directo no se «pausa», se apaga.
  audio.addEventListener('pause', () => { if (state.stationId && state.status === 'playing') stop() })
  return audio
}

export function stop() {
  attempt += 1
  destroyHls()
  if (audio) {
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
  }
  if (state.stationId || state.status !== 'idle') setState({ stationId: null, status: 'idle' })
}

/** Sintoniza [station]; si ya suena, la apaga. */
export async function tune(station) {
  if (state.stationId === station.id && state.status !== 'error') {
    stop()
    return
  }
  stop()
  const mine = attempt
  setState({ stationId: station.id, status: 'loading' })
  window.dispatchEvent(new CustomEvent(PAUSE_EVENT))
  const media = element()
  const url = streamFor(station)
  const fail = () => { if (mine === attempt) { destroyHls(); setState({ status: 'error' }) } }
  // Algunos flujos responden 200 y envían datos, pero el motor de medios no llega a arrancarlos: sin este plazo la
  // casilla se quedaría en «Sintonizando…» para siempre.
  setTimeout(() => { if (mine === attempt && state.status === 'loading') fail() }, TUNE_TIMEOUT_MS)
  try {
    if (isHlsUrl(url) && !media.canPlayType(HLS_MIME)) {
      const { default: Hls } = await import('hls.js')
      if (mine !== attempt) return
      if (!Hls.isSupported()) { fail(); return }
      // Sin worker: la CSP de la app no permite crearlo desde un blob y para audio no hace falta.
      hls = new Hls({ enableWorker: false, lowLatencyMode: true })
      hls.on(Hls.Events.ERROR, (_event, data) => { if (data.fatal) fail() })
      hls.loadSource(url)
      hls.attachMedia(media)
    } else {
      media.src = url
    }
    await media.play()
  } catch {
    // Elegir otra emisora o apagar esta aborta este play(): no es un fallo.
    if (mine === attempt) fail()
  }
}

export const subscribe = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const getState = () => state

if (typeof window !== 'undefined') {
  window.addEventListener(PLAY_EVENT, () => { if (state.stationId) stop() })
}
