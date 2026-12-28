import { invoke, isTauri } from '@tauri-apps/api/core'
import { VIDEOS_TAB_PARAMS, spanishTitles } from './asmrModel.js'

/**
 * Títulos en español de los vídeos más nuevos de un canal, pedidos a la web de YouTube desde el equipo del usuario (el
 * catálogo de Mysic los da en inglés). Solo en la app de escritorio. Si algo falla devuelve `null` y la sección se queda
 * con los títulos del catálogo: es un retoque, nunca debe impedir que se vean los vídeos.
 */
export async function fetchSpanishTitles(channelId) {
  if (!isTauri()) return null
  try {
    const raw = await invoke('youtube_browse_es', { body: JSON.stringify({ browseId: channelId, params: VIDEOS_TAB_PARAMS }) })
    const titles = spanishTitles(JSON.parse(raw))
    return Object.keys(titles).length ? titles : null
  } catch {
    return null
  }
}
