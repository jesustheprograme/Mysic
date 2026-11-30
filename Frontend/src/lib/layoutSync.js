// Medidas de diseño «ya». Las rejillas calculan columnas y ventanas con ResizeObserver, que llega un fotograma tarde;
// durante una View Transition (contraer/desplegar el controlador) ni siquiera llega hasta que la animación ya corre,
// y el contenido se recolocaba a mitad de camino. Quien mide por tamaño se apunta aquí y `flushLayoutSync()` les
// hace medir en el acto, antes de capturar el estado nuevo (ver lib/dockTransition.js).
const listeners = new Set()

/** Apunta una función de medida. Devuelve cómo quitarla. */
export function onLayoutSync(measure) {
  listeners.add(measure)
  return () => listeners.delete(measure)
}

/** Hace medir a todos los apuntados. Un fallo en uno no impide al resto. */
export function flushLayoutSync() {
  for (const measure of [...listeners]) {
    try { measure() } catch { /* una medida rota no debe romper la transición */ }
  }
}
