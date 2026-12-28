import { useSyncExternalStore } from 'react'

// Menú contextual único de la app: cualquier elemento lo abre con `onContextMenu={ctxMenu(kind, entry)}` y un solo
// <ContextMenuHost /> lo pinta en el cursor. Así no hay un menú (ni un oyente) montado por cada tarjeta o fila.
let state = null
const listeners = new Set()

function set(next) {
  state = next
  listeners.forEach((listener) => listener())
}

// Sondeo para arrastrar: cualquier elemento con menú contextual sabe qué canción/álbum/playlist/artista es. Al empezar un
// arrastre se le envía un `contextmenu` de mentira y, en vez de abrir el menú, se recoge lo que representa.
let probe = null

/** Si hay un sondeo en curso, recoge `{ kind, entry }` y devuelve true (no hay que abrir ningún menú). */
export function captureProbe(kind, entry, event) {
  if (!probe) return false
  event.preventDefault()
  event.stopPropagation()
  if (entry?.id) probe.found = { entry, kind }
  return true
}

/** Qué representa el elemento del DOM (o su contenedor): `{ kind, entry }` o null. */
export function probeItem(element) {
  probe = { found: null }
  try {
    element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    return probe.found
  } finally {
    probe = null
  }
}

/** Manejador de clic derecho para un elemento de tipo `kind` ('song' | 'album' | 'playlist' | 'artist'). */
export const ctxMenu = (kind, entry) => (event) => {
  if (captureProbe(kind, entry, event)) return
  if (!entry?.id) return
  event.preventDefault()
  event.stopPropagation()
  set({ entry, kind, x: event.clientX, y: event.clientY })
}

/** Abre el menú en un punto concreto (el botón "…" de una fila lo abre bajo sí mismo). */
export function openContextMenu(kind, entry, point) {
  if (entry?.id) set({ entry, kind, x: point.x, y: point.y })
}

export const closeContextMenu = () => { if (state) set(null) }

const subscribe = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Menú abierto ahora: { kind, entry, x, y } o null. */
export const useContextMenu = () => useSyncExternalStore(subscribe, () => state)
