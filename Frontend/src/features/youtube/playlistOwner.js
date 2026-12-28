// El nombre de quien hizo una playlist. YouTube Music solo lo trae en la biblioteca, al principio de la descripción
// ("The adventurer • 46 tracks"); la página de la playlist no lo da.

/** Autor a partir de una descripción "Autor • 46 tracks". Vacío si no hay autor (solo el número de canciones o el tipo). */
export function ownerFromDescription(description) {
  const first = String(description ?? '').split(' • ')[0].trim()
  return /^\d|^(playlist|lista de reproducción|auto playlist)$/i.test(first) ? '' : first
}

const bare = (id) => String(id ?? '').replace(/^VL/, '')

/** Autor de la playlist `id` según la biblioteca, o vacío si no está en ella. */
export function libraryOwner(playlists, id) {
  const playlist = (playlists ?? []).find((item) => bare(item.id) === bare(id))
  return playlist ? ownerFromDescription(playlist.author ?? playlist.description) : ''
}

const WORDS = [[/\bPrivate\b/g, 'Privada'], [/\bPublic\b/g, 'Pública'], [/\bUnlisted\b/g, 'Oculta'], [/\b(tracks|songs)\b/g, 'canciones'], [/\b(track|song)\b/g, 'canción']]

/** La línea de datos de la página ("Playlist • Private • 2026") en español; un texto escrito por el autor no se toca. */
export const spanishPlaylistMeta = (description) => (/^(Playlist|Auto playlist)\b.* • /.test(description ?? '')
  ? WORDS.reduce((text, [from, to]) => text.replace(from, to), description)
  : description)
