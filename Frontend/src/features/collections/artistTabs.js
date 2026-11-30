// Pastillas de «Ver todo» de un artista o canal: solo salen las que tienen contenido. Lógica pura (sin React).

export const TAB_LABELS = {
  albums: 'Álbumes',
  eps: 'EP',
  playlists: 'Listas',
  singles: 'Sencillos',
  songs: 'Canciones',
  videos: 'Vídeos',
}

const isAlbum = (release) => release.releaseType === 'album' || (!release.releaseType && release.songCount !== 1)
const isEp = (release) => release.releaseType === 'ep'
const isSingle = (release) => release.releaseType === 'single' || (!release.releaseType && release.songCount === 1)

/** Reparte los lanzamientos por tipo (mismos criterios que las secciones de la página del artista). */
export function splitReleases(releases = []) {
  return {
    albums: releases.filter(isAlbum),
    eps: releases.filter(isEp),
    singles: releases.filter(isSingle),
  }
}

/**
 * Pastillas que se muestran, en orden, cada una con su número de elementos. Un artista: Canciones, Álbumes, EP,
 * Sencillos, Vídeos y Listas. Un canal de YouTube (sus vídeos hacen de canciones): Vídeos y Listas.
 */
export function buildArtistTabs({ playlistCount = 0, releases = [], songCount = 0, videoCount = 0, videosOnly = false }) {
  const { albums, eps, singles } = splitReleases(releases)
  const tabs = []
  const add = (key, count) => {
    if (count > 0) tabs.push({ count, key, label: TAB_LABELS[key] })
  }
  add(videosOnly ? 'videos' : 'songs', songCount)
  add('albums', albums.length)
  add('eps', eps.length)
  add('singles', singles.length)
  if (!videosOnly) add('videos', videoCount)
  add('playlists', playlistCount)
  return tabs
}

/** La pastilla activa: la elegida si sigue existiendo; si no, la primera. */
export function activeTabKey(tabs, chosen) {
  return tabs.some((tab) => tab.key === chosen) ? chosen : tabs[0]?.key ?? null
}

/** Tabulador con flechas (patrón WAI-ARIA de pestañas): la siguiente o anterior, dando la vuelta. */
export function nextTabKey(tabs, currentKey, direction) {
  if (!tabs.length) return null
  const index = tabs.findIndex((tab) => tab.key === currentKey)
  const next = (Math.max(0, index) + direction + tabs.length) % tabs.length
  return tabs[next].key
}
