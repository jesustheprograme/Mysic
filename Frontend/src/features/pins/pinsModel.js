import { ownerFromDescription } from '../youtube/playlistOwner.js'

// Fijados de la segunda barra lateral: canciones, álbumes, playlists y artistas soltados ahí.
export const PIN_KINDS = ['song', 'album', 'playlist', 'artist']
export const MAX_PINS = 200

const KIND_LABELS = { album: 'Álbum', artist: 'Artista', playlist: 'Playlist', song: 'Canción' }

export const pinKey = (kind, id) => `${kind}:${id}`

const artistNames = (entry) => (Array.isArray(entry.artists)
  ? entry.artists.map((artist) => artist?.name ?? artist).filter(Boolean).join(', ')
  : '')

/** Fijado a partir de lo que representa un elemento (`{ kind, entry }` del menú contextual), o null si no se puede fijar. */
export function toPin(item, owner) {
  const { entry, kind } = item ?? {}
  if (!PIN_KINDS.includes(kind) || !entry?.id) return null
  const detail = kind === 'song' ? entry.artist || artistNames(entry) || entry.subtitle
    // Las playlists de Mysic (traen sus canciones) son del usuario: su descripción no nombra al autor.
    : kind === 'playlist' ? (Array.isArray(entry.songs) ? owner : entry.author || ownerFromDescription(entry.description))
      : entry.artist
  return {
    entry,
    image: entry.thumbnail || entry.artwork || '',
    key: pinKey(kind, entry.id),
    kind,
    subtitle: [KIND_LABELS[kind], detail].filter(Boolean).join(' · '),
    title: entry.title || entry.name || KIND_LABELS[kind],
  }
}

/** Pone `pin` antes del fijado `beforeKey` (o al final). Si ya estaba, se mueve: no se duplica. */
export function placePin(pins, pin, beforeKey = null) {
  if (!pin || pin.key === beforeKey) return pins
  const rest = pins.filter((other) => other.key !== pin.key)
  const index = rest.findIndex((other) => other.key === beforeKey)
  const next = index < 0 ? [...rest, pin] : [...rest.slice(0, index), pin, ...rest.slice(index)]
  return next.slice(0, MAX_PINS)
}

export const removePin = (pins, key) => pins.filter((pin) => pin.key !== key)

/** Lo guardado en disco puede venir de otra versión: solo se conservan los fijados bien formados. */
export const cleanPins = (stored) => (Array.isArray(stored)
  ? stored.filter((pin) => pin?.entry?.id && PIN_KINDS.includes(pin.kind) && pin.key === pinKey(pin.kind, pin.entry.id))
  : [])
