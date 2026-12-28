import { useEffect, useState } from 'react'
import { sizedImage } from '../../lib/imageSize.js'
import { api } from '../youtube/lib/api.js'
import { ShelfHeading } from '../youtube/ShelfLayouts.jsx'
import { ASMR_CHANNEL_ID, ASMR_TITLE, asmrDuration, asmrVideos, withSpanishTitles } from './asmrModel.js'
import { fetchSpanishTitles } from './asmrTitles.js'
import './asmr.css'

// Cuánto se espera a los títulos en español una vez llegado el catálogo.
const TITLES_GRACE_MS = 2500

// Cuánto se enseña el esqueleto esperando al canal. Pasado esto, si sigue sin responder, el bloque se retira en vez de
// latir para siempre (como en el móvil).
const PATIENCE_MS = 10000

/**
 * El bloque «ASMR» del Inicio, bajo Radio: una cadena horizontal con los vídeos del canal y «Ver todo», que abre la
 * página del canal. Pulsar un vídeo lo reproduce con el reproductor de Mysic (en el escritorio suena su audio).
 */
export default function AsmrShelf({ controller }) {
  const [state, setState] = useState({ status: 'loading', videos: [] })

  useEffect(() => {
    const abort = new AbortController()
    const giveUp = setTimeout(() => setState((current) => (current.status === 'loading' ? { status: 'failed', videos: [] } : current)), PATIENCE_MS)
    // Los títulos del catálogo vienen en inglés: se piden también en español y se cambian al llegar los dos. Si el
    // segundo falla o tarda más que el catálogo, no se espera (se quedan los del catálogo).
    const spanish = fetchSpanishTitles(ASMR_CHANNEL_ID)
    api.artistSongs(ASMR_CHANNEL_ID, abort.signal)
      .then(async (channel) => {
        const videos = asmrVideos(channel?.songs)
        const titles = await Promise.race([spanish, new Promise((resolve) => setTimeout(resolve, TITLES_GRACE_MS, null))])
        if (abort.signal.aborted) return
        const shown = withSpanishTitles(videos, titles)
        setState({ status: shown.length ? 'ready' : 'failed', videos: shown })
      })
      .catch(() => { if (!abort.signal.aborted) setState({ status: 'failed', videos: [] }) })
      .finally(() => clearTimeout(giveUp))
    return () => { abort.abort(); clearTimeout(giveUp) }
  }, [])

  // Sin conexión o sin respuesta el bloque no estorba.
  if (state.status === 'failed') return null
  const loading = state.status === 'loading'
  const { currentSong } = controller.player
  return (
    <section className="sl-shelf asmr-shelf" aria-busy={loading || undefined} aria-labelledby="asmr-shelf-title">
      <ShelfHeading
        action={loading ? undefined : <button className="sl-see-all" type="button" onClick={() => controller.openArtist(ASMR_CHANNEL_ID)}>Ver todo</button>}
        id="asmr-shelf-title"
        kind="asmr"
        title={ASMR_TITLE}
      />
      <ul className="asmr-row">
        {loading
          ? Array.from({ length: 4 }, (_, index) => <li className="asmr-card asmr-card--skeleton" key={index} aria-hidden="true"><i /><b /><b /></li>)
          : state.videos.map((video) => {
            const duration = asmrDuration(video.durationSeconds)
            return (
              <li className="asmr-card" key={video.id}>
                <button
                  className={`asmr-card__button${currentSong?.id === video.id ? ' asmr-card__button--active' : ''}`}
                  onClick={() => controller.playSongs(state.videos, video.id)}
                  onPointerEnter={() => controller.player.warmSong?.(video)}
                  title={video.title}
                  type="button"
                >
                  <span className="asmr-card__thumb">
                    {video.thumbnail ? <img alt="" decoding="async" height="135" loading="lazy" src={sizedImage(video.thumbnail, 240)} width="240" /> : null}
                    {duration && <small>{duration}</small>}
                  </span>
                  <strong>{video.title}</strong>
                </button>
              </li>
            )
          })}
      </ul>
    </section>
  )
}
