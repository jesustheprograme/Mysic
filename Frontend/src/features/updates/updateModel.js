// Estado de «actualizar desde dentro de la app» (escritorio). Lógica pura: lo nativo (plugin updater de Tauri) entra
// por `checkForUpdate` y `relaunch`, así se prueba sin ventana. Las actualizaciones son siempre opcionales.

/** Cada cuánto se busca en silencio, además de al arrancar. */
export const CHECK_EVERY_MS = 6 * 60 * 60 * 1000
/** Espera tras arrancar: que la primera búsqueda no compita con la carga de Inicio. */
export const FIRST_CHECK_AFTER_MS = 15_000

const BUSY = new Set(['checking', 'downloading', 'installing'])
const INITIAL = { dismissed: false, error: '', notes: '', progress: null, status: 'idle', version: '' }

/** Texto corto de un error para enseñarlo; nunca vacío. */
export function errorText(error) {
  const text = typeof error === 'string' ? error : error?.message
  return String(text || 'Error desconocido').slice(0, 200)
}

/** Fracción descargada (0-1) o null si el servidor no dijo el tamaño. */
export function progressOf(downloaded, total) {
  if (!(total > 0)) return null
  return Math.min(1, Math.max(0, downloaded / total))
}

/** El aviso flotante se ve con versión nueva sin descartar, durante la instalación y si esta falla. */
export function bannerVisible(state) {
  if (state.status === 'downloading' || state.status === 'installing') return true
  if (state.status === 'available') return !state.dismissed
  return state.status === 'error' && state.failedStep === 'install'
}

/**
 * `checkForUpdate()` resuelve a null (no hay) o a `{ version, body, downloadAndInstall(onEvent) }`.
 * `readDismissed()` / `writeDismissed(version)`: la versión que la persona ya dijo «Ahora no».
 */
export function createUpdateStore({ checkForUpdate, readDismissed = () => '', relaunch, writeDismissed = () => {} }) {
  let state = INITIAL
  let pending = null
  const listeners = new Set()
  const set = (patch) => {
    state = { ...state, ...patch }
    for (const listener of listeners) listener()
  }

  /** `manual`: lo pidió la persona, así que se enseña el resultado (también «no hay» y los errores). */
  async function check({ manual = false } = {}) {
    if (BUSY.has(state.status)) return
    const before = state
    if (manual) set({ error: '', failedStep: undefined, status: 'checking' })
    try {
      const update = await checkForUpdate()
      if (!update) {
        pending = null
        if (manual || before.status === 'available') set({ ...INITIAL, status: manual ? 'upToDate' : 'idle' })
        return
      }
      pending = update
      set({
        dismissed: manual ? false : readDismissed() === update.version,
        error: '',
        failedStep: undefined,
        notes: String(update.body || '').trim(),
        progress: null,
        status: 'available',
        version: update.version,
      })
    } catch (error) {
      // En silencio (sin red, GitHub caído, aún sin publicaciones) no se molesta: queda como estaba.
      if (manual) set({ error: errorText(error), failedStep: 'check', status: 'error' })
    }
  }

  async function install() {
    if (!pending || BUSY.has(state.status)) return
    let downloaded = 0
    let total = 0
    set({ dismissed: false, error: '', failedStep: undefined, progress: null, status: 'downloading' })
    try {
      await pending.downloadAndInstall((event) => {
        if (event.event === 'Started') total = event.data?.contentLength ?? 0
        else if (event.event === 'Progress') {
          downloaded += event.data?.chunkLength ?? 0
          set({ progress: progressOf(downloaded, total) })
        } else if (event.event === 'Finished') set({ progress: 1, status: 'installing' })
      })
      set({ progress: 1, status: 'installing' })
      // En Windows el instalador ya cierra la app; en el resto hay que reiniciarla.
      await relaunch()
    } catch (error) {
      set({ error: errorText(error), failedStep: 'install', progress: null, status: 'error' })
    }
  }

  function dismiss() {
    if (state.status === 'available') {
      writeDismissed(state.version)
      set({ dismissed: true })
    } else if (state.status === 'error') {
      // Tras un fallo al instalar, la versión sigue pendiente: se puede reintentar desde el menú.
      set(pending ? { dismissed: true, error: '', failedStep: undefined, status: 'available' } : { ...INITIAL })
    }
  }

  return {
    check,
    dismiss,
    getState: () => state,
    install,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

/** Busca al arrancar y luego cada 6 h, en silencio. Devuelve cómo pararlo. */
export function scheduleChecks(store, { clearTimer = clearTimeout, setTimer = setTimeout } = {}) {
  let timer = null
  let stopped = false
  const tick = (delay) => {
    timer = setTimer(async () => {
      await store.check()
      if (!stopped) tick(CHECK_EVERY_MS)
    }, delay)
  }
  tick(FIRST_CHECK_AFTER_MS)
  return () => {
    stopped = true
    if (timer !== null) clearTimer(timer)
  }
}
