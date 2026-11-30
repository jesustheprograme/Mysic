// Conecta el modelo (updateModel.js) con el plugin updater de Tauri. Solo se usa en la ventana principal de escritorio.
// Los plugins se importan al usarlos: nada de esto pesa en el arranque.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { isDesktopShell } from '../../lib/desktopShell.js'
import { createUpdateStore, scheduleChecks } from './updateModel.js'

const DISMISSED_KEY = 'mysic:update-dismissed'

const store = createUpdateStore({
  checkForUpdate: async () => (await import('@tauri-apps/plugin-updater')).check(),
  readDismissed: () => {
    try { return localStorage.getItem(DISMISSED_KEY) || '' } catch { return '' }
  },
  relaunch: async () => (await import('@tauri-apps/plugin-process')).relaunch(),
  writeDismissed: (version) => {
    try { localStorage.setItem(DISMISSED_KEY, version) } catch { /* cuota llena: solo se pierde el recuerdo */ }
  },
})

/** Búsqueda silenciosa al arrancar y cada 6 horas. Devuelve cómo pararla. */
export function startUpdateChecks() {
  return scheduleChecks(store)
}

export function useAppUpdate() {
  const state = useSyncExternalStore(store.subscribe, store.getState)
  return {
    ...state,
    check: () => store.check({ manual: true }),
    dismiss: store.dismiss,
    install: store.install,
  }
}

/** Versión instalada («0.1.243») o '' fuera de la app de escritorio. */
export function useAppVersion() {
  const [version, setVersion] = useState('')
  useEffect(() => {
    if (!isDesktopShell()) return undefined
    let cancelled = false
    import('@tauri-apps/api/app')
      .then((app) => app.getVersion())
      .then((value) => { if (!cancelled) setVersion(value) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])
  return version
}
