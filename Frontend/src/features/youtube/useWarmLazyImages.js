import { useEffect } from 'react'

/** Carátulas que se piden por tanda y pausa entre tandas: la carga es completa pero nunca una ráfaga de golpe. */
export const WARM_BATCH = 8
export const WARM_GAP_MS = 140

/** Las `size` primeras de la lista (las que quedan por pedir, en orden de pantalla). */
export function takeBatch(pending, size = WARM_BATCH) {
  return Array.from(pending).slice(0, Math.max(0, size))
}

/**
 * Las carátulas de los bloques de más abajo son `loading="lazy"`: el navegador no las descarga hasta que se acercan a
 * la pantalla, así que sin desplazarse el Inicio se veía a medias. Aquí se piden todas, pero de WARM_BATCH en WARM_BATCH,
 * cuando el navegador está libre y con una pausa entre tandas. Se vigila el contenedor: los bloques se pintan poco a
 * poco (ver useProgressiveCount) y los que lleguen después se atienden igual.
 */
export default function useWarmLazyImages(rootRef) {
  useEffect(() => {
    const root = rootRef.current
    if (!root) return undefined
    let cancelled = false
    let running = false
    let timer = 0
    let idle = 0
    const cancelPending = () => {
      clearTimeout(timer)
      if (typeof globalThis.cancelIdleCallback === 'function') globalThis.cancelIdleCallback(idle)
      else clearTimeout(idle)
    }
    const step = () => {
      if (cancelled) return
      const pending = root.querySelectorAll('img[loading="lazy"]')
      if (!pending.length) { running = false; return }
      for (const image of takeBatch(pending)) image.loading = 'eager'
      timer = setTimeout(schedule, WARM_GAP_MS)
    }
    function schedule() {
      running = true
      cancelPending()
      idle = typeof globalThis.requestIdleCallback === 'function'
        ? globalThis.requestIdleCallback(step, { timeout: 400 })
        : setTimeout(step, 0)
    }
    // Bloques nuevos pintados: se reanuda la cola (si ya estaba en marcha, no se duplica).
    const observer = new MutationObserver(() => { if (!running) schedule() })
    observer.observe(root, { childList: true, subtree: true })
    schedule()
    return () => {
      cancelled = true
      observer.disconnect()
      cancelPending()
    }
  }, [rootRef])
}
