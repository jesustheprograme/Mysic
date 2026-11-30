import { useCallback, useRef } from 'react'

/**
 * Devuelve una función con identidad fija que siempre llama a la última `callback` recibida. Sirve para pasar a filas
 * memoizadas los manejadores que el padre crea en línea (`(id) => ...`) sin que cada render del padre las vuelva a pintar.
 * Si no hay callback devuelve `undefined`, para que `onX?.()` siga funcionando igual.
 */
export default function useStableCallback(callback) {
  const latest = useRef(callback)
  latest.current = callback
  const stable = useCallback((...args) => latest.current?.(...args), [])
  return callback ? stable : undefined
}