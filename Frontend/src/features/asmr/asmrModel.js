/** El título del bloque de Inicio (el mismo que en la app del móvil). */
export const ASMR_TITLE = 'ASMR (Auspiciado por Marck)'

/** El canal de la sección (`@KaoriIno` en YouTube): su id de canal, que es lo que entiende el catálogo de Mysic. */
export const ASMR_CHANNEL_ID = 'UCwLIuj5Ax86UniggwrTU84Q'

/** Cuántos vídeos asoman en el Inicio; el resto, en «Ver todo» (la página del canal). */
export const ASMR_SHOWN = 12

/** «1:05:09» o «4:20» (vacío si no hay duración). */
export function asmrDuration(seconds) {
  const total = Math.trunc(Number(seconds))
  if (!Number.isFinite(total) || total <= 0) return ''
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = String(total % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}

/** Pestaña «Vídeos» de un canal (el parámetro que pide la web de YouTube; el mismo que usa la app del móvil). */
export const VIDEOS_TAB_PARAMS = 'EgZ2aWRlb3PyBgQKAjoA'

/**
 * Títulos en español de la respuesta de la web de YouTube (`browse` con `hl=es`) para la pestaña «Vídeos» de un canal:
 * `{ [idDeVídeo]: título }`. Entiende el formato actual (`lockupViewModel`) y el anterior (`videoRenderer`); lo que no
 * reconoce se ignora, de modo que un cambio de YouTube deja los títulos como estaban en vez de romper el bloque.
 */
export function spanishTitles(response) {
  const titles = {}
  const tabs = response?.contents?.twoColumnBrowseResultsRenderer?.tabs
  const tab = (Array.isArray(tabs) ? tabs : []).map((entry) => entry?.tabRenderer).find((entry) => entry?.selected)
  const rows = tab?.content?.richGridRenderer?.contents
  for (const row of Array.isArray(rows) ? rows : []) {
    const content = row?.richItemRenderer?.content
    const lockup = content?.lockupViewModel
    const video = content?.videoRenderer
    const id = lockup?.contentId ?? video?.videoId
    const title = lockup?.metadata?.lockupMetadataViewModel?.title?.content ?? video?.title?.runs?.[0]?.text
    if (typeof id === 'string' && typeof title === 'string' && title.trim()) titles[id] = title.trim()
  }
  return titles
}

/** Los mismos vídeos con el título en español cuando se conoce; el resto se queda como llegó del catálogo. */
export function withSpanishTitles(videos, titles) {
  if (!titles) return videos
  return videos.map((video) => (titles[video.id] && titles[video.id] !== video.title ? { ...video, title: titles[video.id] } : video))
}

/**
 * Los vídeos que se enseñan en el Inicio, de lo que devuelve `GET /artist/:id/songs` del catálogo: sin repetidos, sin
 * entradas sin id o sin título, en el mismo orden (del más nuevo al más antiguo). El catálogo trae las pistas con la
 * forma que entiende el reproductor, así que se dejan tal cual.
 */
export function asmrVideos(songs, limit = ASMR_SHOWN) {
  const seen = new Set()
  const videos = []
  for (const song of Array.isArray(songs) ? songs : []) {
    if (!song?.id || !song.title || seen.has(song.id)) continue
    seen.add(song.id)
    videos.push(song)
    if (videos.length >= limit) break
  }
  return videos
}
