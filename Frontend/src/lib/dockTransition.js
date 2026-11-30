import { flushSync } from 'react-dom'
import { flushLayoutSync } from './layoutSync.js'

/**
 * Contrae/despliega el controlador derecho con una View Transition: el cambio de estado se hace de una vez y el
 * navegador anima instantáneas (sin recalcular el diseño en cada fotograma, que era lo que parpadeaba).
 * Sin soporte, con movimiento reducido o si ya hay una transición en curso, aplica el cambio sin animar.
 * Los estilos de la transición cuelgan de `html.dock-vt` (styles/movimiento.css).
 */
export function runDockTransition(update) {
  const root = document.documentElement
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  if (reduced || typeof document.startViewTransition !== 'function' || root.classList.contains('dock-vt')) {
    update()
    return
  }
  root.classList.add('dock-vt')
  // Tras el cambio, las rejillas miden y se recolocan EN EL ACTO (layoutSync), antes de capturar el estado nuevo.
  // Si no, lo hacían con ResizeObserver a mitad de la animación (medido: 319 de 400 elementos de Inicio saltaban;
  // eso era el «rebote»). Esperar fotogramas no sirve: durante la transición el navegador no los entrega.
  const transition = document.startViewTransition(() => {
    flushSync(update)
    // Dentro de flushSync: fuera de él React apunta estos cambios con prioridad normal y los pinta un fotograma tarde.
    flushSync(flushLayoutSync)
  })
  const done = () => root.classList.remove('dock-vt')
  transition.finished.then(done, done)
}
