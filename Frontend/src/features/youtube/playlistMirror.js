// Espejo de las playlists de Mysic en la cuenta de YouTube Music vinculada.
//
// Crear, renombrar, añadir o quitar canciones y borrar una playlist de Mysic se refleja también en la cuenta del
// usuario (la copia se guarda en `youtubePlaylistId`). Mysic es siempre lo primero: el espejo va por detrás, sin
// bloquear la interfaz. Si no hay cuenta vinculada (409) o el servidor es antiguo (404), no se hace nada y la
// playlist sigue siendo solo de Mysic. Un fallo de YouTube nunca deshace lo hecho en Mysic: se avisa una vez.
//
// Lo que no es de YouTube (archivos locales, importadas sin id de vídeo) no se puede espejar y se omite.
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/

export const isUnlinked = (error) => error?.status === 409 || error?.status === 404 || error?.code === 'YOUTUBE_NOT_LINKED'

/** Ids de vídeo de YouTube de una lista de pistas, sin repetir y sin lo que no sea de YouTube. */
export function youtubeVideoIds(tracks) {
  const ids = (Array.isArray(tracks) ? tracks : [])
    .filter((track) => track?.source === 'youtube' && VIDEO_ID.test(String(track.id)))
    .map((track) => String(track.id))
  return [...new Set(ids)]
}

/**
 * `api`: { createPlaylist, renamePlaylist, deletePlaylist, setInPlaylist } (ver features/youtube/lib/api.js).
 * `link(playlistId, youtubePlaylistId)`: guarda el vínculo en la playlist de Mysic.
 * `report(message)`: avisa a la persona de un fallo real (no de "sin cuenta vinculada").
 */
export function createPlaylistMirror({ api, link, report = () => {} }) {
  // playlistId de Mysic → promesa del id de YouTube mientras la copia se está creando.
  const pending = new Map()

  const fail = (what, error) => {
    if (isUnlinked(error)) return
    report(`No se pudo ${what} en tu cuenta de YouTube Music. La playlist de Mysic sí se guardó.`)
  }

  /** Id de la copia en YouTube, esperando a que termine de crearse si aún está en marcha. */
  const youtubeIdOf = async (playlist) => {
    if (!playlist) return null
    if (playlist.youtubePlaylistId) return playlist.youtubePlaylistId
    return (await pending.get(playlist.id)) ?? null
  }

  return {
    youtubeIdOf,

    /** Crea la copia en YouTube con las canciones de YouTube que ya tenga. No espera: devuelve la promesa por si hace falta. */
    create(playlist) {
      if (!playlist?.id || playlist.youtubePlaylistId) return Promise.resolve(playlist?.youtubePlaylistId ?? null)
      const job = (async () => {
        try {
          const created = await api.createPlaylist({
            title: playlist.title,
            description: playlist.description ?? '',
            videoIds: youtubeVideoIds(playlist.tracks),
          })
          if (!created?.playlistId) return null
          await link(playlist.id, created.playlistId)
          if (created.partial) report('La playlist se creó en YouTube Music, pero no todas las canciones llegaron.')
          return created.playlistId
        } catch (error) {
          fail('crear la playlist', error)
          return null
        } finally {
          pending.delete(playlist.id)
        }
      })()
      pending.set(playlist.id, job)
      return job
    },

    /** Renombrar o cambiar la descripción. */
    async rename(playlist, changes) {
      const title = typeof changes?.title === 'string' ? changes.title : undefined
      const description = typeof changes?.description === 'string' ? changes.description : undefined
      if (title === undefined && description === undefined) return false
      const id = await youtubeIdOf(playlist)
      if (!id) return false
      try {
        await api.renamePlaylist(id, { title, description })
        return true
      } catch (error) {
        fail('renombrar la playlist', error)
        return false
      }
    },

    /** Añadir o quitar una canción de YouTube. */
    async setTrack(playlist, song, included) {
      if (song?.source !== 'youtube' || !VIDEO_ID.test(String(song.id))) return false
      const id = await youtubeIdOf(playlist)
      if (!id) return false
      try {
        await api.setInPlaylist(id, String(song.id), included)
        return true
      } catch (error) {
        fail(included ? 'añadir la canción' : 'quitar la canción', error)
        return false
      }
    },

    /** Borrar la copia. Solo si la playlist estaba vinculada. */
    async remove(playlist) {
      const id = await youtubeIdOf(playlist)
      if (!id) return false
      try {
        await api.deletePlaylist(id)
        return true
      } catch (error) {
        fail('borrar la playlist', error)
        return false
      }
    },
  }
}
