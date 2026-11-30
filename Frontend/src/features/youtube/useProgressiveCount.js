import { useEffect, useRef, useState } from 'react'

/**
 * Cuántos elementos de una lista se pintan ya: empieza con `initial` y suma `step` en cada hueco libre del navegador
 * hasta llegar a `total`. Los datos se piden y llegan juntos; lo que se reparte es el trabajo de pintarlos (cada bloque
 * del Inicio monta decenas de tarjetas e imágenes), para que los primeros se vean enseguida y el hilo principal no se
 * quede atascado pintando todo de golpe.
 *
 * `resetKey`: al cambiar (otra vista, otro ánimo) se vuelve a empezar. El contador nunca baja mientras la clave no
 * cambie: las secciones ya pintadas no desaparecen si llegan más. Con `prefers-reduced-motion` o sin
 * requestIdleCallback se reparte igual, solo que con temporizador.
 */
export function nextCount(current, total, step) {
  return Math.min(total, current + step)
}

export default function useProgressiveCount(total, { initial = 3, step = 3, resetKey = '' } = {}) {
  const [state, setState] = useState({ key: resetKey, count: initial })
  const count = state.key === resetKey ? state.count : initial
  const totalRef = useRef(total)
  totalRef.current = total

  useEffect(() => {
    if (count >= total) return undefined
    const advance = () => setState((current) => {
      const base = current.key === resetKey ? current.count : initial
      return { key: resetKey, count: nextCount(base, totalRef.current, step) }
    })
    let handle
    if (typeof globalThis.requestIdleCallback === 'function') {
      handle = globalThis.requestIdleCallback(advance, { timeout: 160 })
      return () => globalThis.cancelIdleCallback?.(handle)
    }
    handle = setTimeout(advance, 60)
    return () => clearTimeout(handle)
  }, [count, total, step, initial, resetKey])

  return Math.min(count, total)
}