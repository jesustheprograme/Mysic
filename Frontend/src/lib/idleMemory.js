// Memoria del WebView cuando la ventana no se usa. La parte nativa (src-tauri/src/webview_memory.rs) baja el objetivo de
// memoria de WebView2 y recorta los procesos del motor (medido: ~84 MB en reposo sin música y ~134 MB minimizada con
// música, frente a 250-350 MB en uso); aquí solo se decide CUÁNDO: con la ventana minimizada o sin foco durante un
// rato, y se vuelve a lo normal al instante al usarla.

/** Espera antes de pasar a reposo: un cambio de ventana de unos segundos no debe soltar nada. */
export const IDLE_AFTER_MS = 20_000
/** Con el mini reproductor abierto la ventana principal ya no es la que se usa: pasa a reposo casi enseguida. */
export const IDLE_AFTER_MS_WITH_MINI = 3_000

/**
 * Controlador puro. `apply(idle)` se llama solo cuando el estado cambia (una vez al entrar en reposo y otra al salir).
 * `away(delay)`: la ventana dejó de usarse; si ya había una espera más larga en marcha, una más corta la sustituye.
 * `back()`: vuelve a usarse.
 */
export function createIdleMemory({ apply, clearTimer = clearTimeout, idleAfterMs = IDLE_AFTER_MS, setTimer = setTimeout }) {
  let timer = null
  let timerDelay = 0
  let idle = false
  const set = (next) => {
    if (next === idle) return
    idle = next
    apply(next)
  }
  return {
    away(delay = idleAfterMs) {
      if (idle) return
      if (timer !== null) {
        if (delay >= timerDelay) return
        clearTimer(timer)
      }
      timerDelay = delay
      timer = setTimer(() => {
        timer = null
        set(true)
      }, delay)
    },
    back() {
      if (timer !== null) {
        clearTimer(timer)
        timer = null
      }
      set(false)
    },
    get idle() { return idle },
  }
}

/**
 * Conecta el controlador con la ventana y con las órdenes nativas. Devuelve una función que lo desconecta.
 * `doc.hasFocus()` es cierto también cuando el foco está dentro de un iframe (el reproductor de YouTube), así que
 * pulsar dentro de él no cuenta como dejar la ventana.
 */
export function startIdleMemory({ doc = document, invoke, win = window }) {
  const controller = createIdleMemory({
    apply: (idle) => { Promise.resolve(invoke('set_webview_idle', { idle })).catch(() => {}) },
  })
  const unused = () => doc.hidden || !doc.hasFocus()
  const check = () => {
    if (!unused()) {
      controller.back()
      return
    }
    controller.away()
    // Si lo que tiene el foco es el mini reproductor, no hace falta esperar tanto.
    Promise.resolve(invoke('mini_player_open')).then((open) => {
      if (open === true && unused()) controller.away(IDLE_AFTER_MS_WITH_MINI)
    }).catch(() => {})
  }
  win.addEventListener('blur', check)
  win.addEventListener('focus', check)
  doc.addEventListener('visibilitychange', check)
  check()
  return () => {
    win.removeEventListener('blur', check)
    win.removeEventListener('focus', check)
    doc.removeEventListener('visibilitychange', check)
    controller.back()
  }
}
