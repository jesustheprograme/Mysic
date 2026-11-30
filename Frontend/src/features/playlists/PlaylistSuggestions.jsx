import { Check, ChevronDown, ListPlus, LoaderCircle, Plus, RefreshCw, RotateCcw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { sizedImage } from '../../lib/imageSize.js'
import { freshSongs } from '../youtube/autoplay.js'
import { api } from '../youtube/lib/api.js'
import './playlist-suggestions.css'

const VISIBLE = 7
// Lo que dura la animación de salida de una fila (debe coincidir con --sg-leave en el CSS).
const LEAVE_MS = 300

/**
 * Sugerencias para una playlist: canciones parecidas (la radio de YouTube Music de una canción de la lista) que se
 * pueden añadir con un clic. Es un botón más de la fila de acciones (Reproducir, Aleatorio…) que abre un desplegable
 * negro; "Actualizar" cambia la canción de partida.
 * El padre lo monta con `key` = id de la playlist, así al cambiar de playlist se reinicia todo.
 */
function PlaylistSuggestions({ onAdd, onPlay, songs }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef(null)
  const [state, setState] = useState({ status: 'loading', items: [] })
  const [refreshNonce, setRefreshNonce] = useState(0)
  const [adding, setAdding] = useState(() => new Set())
  const [added, setAdded] = useState(() => new Set())
  const [leaving, setLeaving] = useState(() => new Set())
  const [failed, setFailed] = useState(() => new Set())
  const songsRef = useRef(songs)
  songsRef.current = songs
  const timersRef = useRef(new Set())

  const seedIds = useMemo(() => songs.filter((song) => song.source !== 'local' && !song.isLocal).map((song) => song.id), [songs])
  const hasSeeds = seedIds.length > 0
  // La lista cambia al añadir una sugerencia; la petición solo se rehace al cambiar de playlist o al actualizar.
  const seedIdsRef = useRef(seedIds)
  seedIdsRef.current = seedIds

  useEffect(() => () => timersRef.current.forEach((timer) => clearTimeout(timer)), [])

  useEffect(() => {
    const ids = seedIdsRef.current
    if (!ids.length) {
      setState({ status: 'empty', items: [] })
      return undefined
    }
    // Primera carga: la última canción añadida (lo más reciente dice más del gusto actual); luego va rotando.
    const seedId = refreshNonce === 0 ? ids[ids.length - 1] : ids[Math.floor(Math.random() * ids.length)]
    const controller = new AbortController()
    setState((current) => ({ status: 'loading', items: current.status === 'ready' ? current.items : [] }))
    api.radio(seedId, controller.signal)
      .then((radio) => {
        if (controller.signal.aborted) return
        const items = freshSongs(radio?.songs, songsRef.current, VISIBLE)
        setState({ status: items.length ? 'ready' : 'empty', items })
      })
      .catch(() => { if (!controller.signal.aborted) setState({ status: 'error', items: [] }) })
    return () => controller.abort()
  }, [refreshNonce, hasSeeds])

  const toggleOpen = () => setOpen((current) => !current)

  // Es un desplegable sobre la tabla: se cierra con Escape o al pulsar fuera.
  useEffect(() => {
    if (!open) return undefined
    const onPointer = (event) => { if (!rootRef.current?.contains(event.target)) setOpen(false) }
    const onKey = (event) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  async function addSuggestion(song) {
    if (adding.has(song.id) || added.has(song.id)) return
    setAdding((current) => new Set(current).add(song.id))
    setFailed((current) => { const next = new Set(current); next.delete(song.id); return next })
    let ok = false
    try {
      ok = Boolean(await onAdd?.(song))
    } catch {
      ok = false
    } finally {
      setAdding((current) => {
        const next = new Set(current)
        next.delete(song.id)
        return next
      })
    }
    if (!ok) {
      // Sin esto el clic parecía perdido: el botón sacude y pasa a «Reintentar» (se puede volver a pulsar).
      setFailed((current) => new Set(current).add(song.id))
      const failTimer = setTimeout(() => {
        setFailed((current) => { const next = new Set(current); next.delete(song.id); return next })
        timersRef.current.delete(failTimer)
      }, 2600)
      timersRef.current.add(failTimer)
      return
    }
    // Primero se enseña la marca de "añadida"; luego la fila se pliega y sale de la lista.
    setAdded((current) => new Set(current).add(song.id))
    const leaveTimer = setTimeout(() => {
      setLeaving((current) => new Set(current).add(song.id))
      const removeTimer = setTimeout(() => {
        setState((current) => ({ ...current, items: current.items.filter((item) => item.id !== song.id) }))
        setLeaving((current) => { const next = new Set(current); next.delete(song.id); return next })
        setAdded((current) => { const next = new Set(current); next.delete(song.id); return next })
        timersRef.current.delete(removeTimer)
      }, LEAVE_MS)
      timersRef.current.add(removeTimer)
      timersRef.current.delete(leaveTimer)
    }, 650)
    timersRef.current.add(leaveTimer)
  }

  if (!hasSeeds) return null

  const loading = state.status === 'loading'
  const playlistIds = new Set(songs.map((song) => song.id))
  const items = state.items.filter((item) => !playlistIds.has(item.id) || added.has(item.id) || leaving.has(item.id))

  return (
    <div className="playlist-suggestions" data-open={open} ref={rootRef}>
      <button
        className="playlist-suggestions__trigger"
        type="button"
        aria-expanded={open}
        aria-controls="playlist-suggestions-body"
        title="Canciones parecidas a las de esta playlist"
        onClick={toggleOpen}
      >
        <ListPlus size={16} strokeWidth={1.9} aria-hidden="true" />
        <span>Sugerencias</span>
        <ChevronDown className="playlist-suggestions__chevron" size={15} strokeWidth={2} aria-hidden="true" />
      </button>

      <div className="playlist-suggestions__body" id="playlist-suggestions-body" role="region" aria-label="Sugerencias para esta playlist" aria-hidden={!open} inert={!open}>
        <div className="playlist-suggestions__head">
          <span>Sugerencias</span>
          <button
            className="playlist-suggestions__refresh"
            type="button"
            aria-label="Actualizar sugerencias"
            title="Actualizar sugerencias"
            disabled={loading}
            onClick={() => setRefreshNonce((nonce) => nonce + 1)}
          >
            <RefreshCw className={loading ? 'is-spinning' : undefined} size={14} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
        <div className="playlist-suggestions__clip">
          {loading && !items.length && (
            <ul className="playlist-suggestions__list" aria-busy="true" aria-label="Cargando sugerencias">
              {Array.from({ length: 5 }, (_, index) => (
                <li className="playlist-suggestions__skeleton" key={index} style={{ '--i': index }}>
                  <i /><span><b /><b /></span>
                </li>
              ))}
            </ul>
          )}
          {state.status === 'error' && <p className="playlist-suggestions__status" role="alert">No se pudieron cargar las sugerencias.</p>}
          {state.status === 'empty' && !items.length && <p className="playlist-suggestions__status">No hay sugerencias nuevas por ahora.</p>}
          {items.length > 0 && (
            <ul className={`playlist-suggestions__list${loading ? ' playlist-suggestions__list--stale' : ''}`}>
              {items.map((song, index) => {
                const isAdding = adding.has(song.id)
                const isAdded = added.has(song.id)
                const isFailed = failed.has(song.id)
                return (
                  <li className={`playlist-suggestions__row${leaving.has(song.id) ? ' playlist-suggestions__row--leaving' : ''}`} key={song.id} style={{ '--i': index }}>
                    <div className="playlist-suggestions__row-inner">
                      <button className="playlist-suggestions__play" type="button" title={`Reproducir ${song.title}`} onClick={() => onPlay?.(song, items)}>
                        {song.thumbnail || song.artwork
                          ? <img loading="lazy" decoding="async" src={sizedImage(song.thumbnail ?? song.artwork, 48)} alt="" />
                          : <span className="playlist-suggestions__art-empty" />}
                        <span className="playlist-suggestions__copy">
                          <strong title={song.title}>{song.title}</strong>
                          <small title={song.artist}>{song.artist}</small>
                        </span>
                      </button>
                      <span className="playlist-suggestions__duration">{song.duration}</span>
                      <button
                        className={`playlist-suggestions__add${isAdded ? ' playlist-suggestions__add--done' : ''}${isFailed ? ' playlist-suggestions__add--failed' : ''}`}
                        type="button"
                        disabled={isAdding || isAdded}
                        aria-label={isFailed ? `No se pudo añadir ${song.title}. Reintentar` : `Añadir ${song.title} a la playlist`}
                        onClick={() => addSuggestion(song)}
                      >
                        {isAdding ? <LoaderCircle className="is-spinning" size={16} aria-hidden="true" /> : isAdded ? <Check size={16} strokeWidth={2.4} aria-hidden="true" /> : isFailed ? <RotateCcw size={15} strokeWidth={2.2} aria-hidden="true" /> : <Plus size={16} strokeWidth={2.2} aria-hidden="true" />}
                        <span>{isAdded ? 'Añadida' : isFailed ? 'Reintentar' : 'Añadir'}</span>
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}

export default PlaylistSuggestions
