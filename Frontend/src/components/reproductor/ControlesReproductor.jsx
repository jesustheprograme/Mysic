import { LoaderCircle, Pause, Play, SkipBack, SkipForward, Volume2, VolumeX } from 'lucide-react'
import { createOverlayScrollbarRef } from '../../lib/overlayScrollbar.js'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import ArtworkImage from '../ArtworkImage.jsx'
import VerticalSpectrum from '../VerticalSpectrum.jsx'
import useWindowedRows from '../../features/collections/hooks/useWindowedRows.js'
import { shouldWindow } from '../../features/collections/hooks/windowMath.js'
import { groupQueue } from './queueGroups.js'
import SongMoreButton from '../../features/youtube/SongMoreButton.jsx'
import { ctxMenu } from '../../features/youtube/contextMenuStore.js'
import { sizedImage } from '../../lib/imageSize.js'
import { formatTime, isRealAlbum, UNKNOWN_ARTIST } from './utilidadesReproductor.js'

// La barra de la cola va en el margen derecho del panel (20 px), fuera de las filas: no tapa los "⋮".
const queueScrollbarRef = createOverlayScrollbarRef({ inset: -10 })

// El dock se repinta unas 5 veces por segundo (currentTime). Estas piezas no dependen del tiempo:
// con `memo` solo se vuelven a renderizar cuando cambian sus propios datos.
// Artista y álbum son enlaces cuando se conoce su id y hay manejador: abren su página. Con `linkByName` (YouTube Music)
// también sin id: el manejador recibe (id, nombre[, artista]) y busca por nombre. "Sencillo" sin id es el relleno del
// servidor para "sin álbum": no se muestra.
// Con `onArtworkClick`, la portada abre "Reproduciendo ahora" a pantalla completa.
const TrackSummary = memo(function TrackSummary({ album, albumId, artwork, artist, artistId, linkByName = false, onAlbumSelect, onArtistSelect, onArtworkClick, title }) {
  const artistLink = onArtistSelect && (artistId || (linkByName && artist && artist !== UNKNOWN_ARTIST))
  const showAlbum = isRealAlbum(album, albumId)
  const albumLink = onAlbumSelect && (albumId || linkByName)
  // Cuadrado exacto: object-fit: cover recorta las franjas negras laterales de las miniaturas de vídeo 16:9. Las
  // miniaturas de vídeo se piden en maxresdefault (la de InnerTube, 400x225, se veía borrosa a 220 px).
  const image = artwork && <ArtworkImage url={artwork} size={220} />
  return (
    <>
      {onArtworkClick ? (
        <button className="player-dock__artwork player-dock__artwork--button" type="button" aria-label="Abrir reproducción a pantalla completa" title="Pantalla completa" onClick={onArtworkClick}>
          {image}
        </button>
      ) : (
        <div className="player-dock__artwork">{image}</div>
      )}
      <div className="player-dock__details">
        <strong>{title}</strong>
        <span className="player-dock__meta">
          {artistLink
            ? <button className="player-dock__link player-dock__link--artist" type="button" title={`Abrir artista ${artist}`} onClick={() => onArtistSelect(artistId, artist)}>{artist}</button>
            : <span className="player-dock__link player-dock__link--artist">{artist}</span>}
          {showAlbum && (
            <>
              <i aria-hidden="true">·</i>
              {albumLink
                ? <button className="player-dock__link" type="button" title={`Abrir álbum ${album}`} onClick={() => onAlbumSelect(albumId, album, artist)}>{album}</button>
                : <span className="player-dock__link">{album}</span>}
            </>
          )}
        </span>
      </div>
    </>
  )
})

export function PlayerPanelContent({ album, albumId, artwork, artist, artistId, currentTime, duration, error, hasAudio, isBuffering = false, isPlaying, linkByName = false, onAlbumSelect, onArtistSelect, onArtworkClick, onNext, onPrevious, onTogglePlayback, progress, title, trackAction = null }) {
  return (
    <>
      <div className={`player-dock__track${trackAction ? '' : ' player-dock__track--without-action'}`}>
        <TrackSummary album={album} albumId={albumId} artwork={artwork} artist={artist} artistId={artistId} linkByName={linkByName} onAlbumSelect={onAlbumSelect} onArtistSelect={onArtistSelect} onArtworkClick={onArtworkClick} title={title} />
        {trackAction}
      </div>

      <div className="player-dock__center">
        <div className="player-dock__transport">
          <button type="button" aria-label="Anterior" title="Anterior" onClick={onPrevious}>
            <SkipBack size={19} fill="currentColor" aria-hidden="true" />
          </button>
          <button
            className="player-dock__play"
            type="button"
            aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
            title={hasAudio ? (isPlaying ? 'Pausar' : 'Reproducir') : 'Audio no disponible'}
            disabled={!hasAudio}
            onClick={onTogglePlayback}
          >
            {isBuffering ? (
              <LoaderCircle className="player-dock__buffering" size={19} aria-hidden="true" />
            ) : isPlaying ? (
              <Pause size={19} fill="currentColor" aria-hidden="true" />
            ) : (
              <Play size={19} fill="currentColor" aria-hidden="true" />
            )}
          </button>
          <button type="button" aria-label="Siguiente" title="Siguiente" onClick={onNext}>
            <SkipForward size={19} fill="currentColor" aria-hidden="true" />
          </button>
        </div>

        <div className="waveform-timeline">
          <span>{formatTime(currentTime)}</span>
          {progress}
          <span>{formatTime(duration)}</span>
        </div>
        {error && <p className="player-dock__error" role="status">{error}</p>}
      </div>
    </>
  )
}

// Los «⋮» de cada canción abren las mismas opciones que en las filas del Inicio (SongMoreButton → menú único de la
// vista). Va como hermano del botón de la fila, no dentro: un botón dentro de un botón no es HTML válido.
const QueueItem = memo(function QueueItem({ index, isActive, item, onSelect }) {
  return (
    <div className={`player-dock__queue-row${item.source === 'youtube' ? ' drag-mark' : ''}`} onContextMenu={item.source === 'youtube' ? ctxMenu('song', item) : undefined}>
      <button
        className={`player-dock__queue-item${isActive ? ' player-dock__queue-item--active' : ''}`}
        type="button"
        onClick={() => onSelect(item, index)}
      >
        <img src={sizedImage(item.artwork, 36)} alt="" width="36" height="36" loading="lazy" decoding="async" />
        <span>
          <strong>{item.title}</strong>
          <small>{item.artist}</small>
        </span>
        <time>{item.durationSeconds > 0 ? formatTime(item.durationSeconds) : ''}</time>
      </button>
      <SongMoreButton className="song-more--queue" song={item} />
    </div>
  )
})

const countLabel = (count) => `${count} ${count === 1 ? 'canción' : 'canciones'} en la cola`

// Fila de un artista o álbum de la cola: abre su página si se conoce su id (y hay manejador); si no, solo informa.
const QueueGroupItem = memo(function QueueGroupItem({ group, isActive, kind, onOpen }) {
  const canOpen = Boolean(group.id && onOpen)
  const label = kind === 'album' ? 'álbum' : 'artista'
  return (
    <button
      className={`player-dock__queue-item player-dock__queue-item--group player-dock__queue-item--${kind}${isActive ? ' player-dock__queue-item--active' : ''}`}
      type="button"
      disabled={!canOpen}
      title={canOpen ? `Abrir ${label} ${group.title}` : group.title}
      onClick={canOpen ? () => onOpen(group.id) : undefined}
    >
      {group.artwork ? <img src={sizedImage(group.artwork, 36)} alt="" width="36" height="36" loading="lazy" decoding="async" /> : <i aria-hidden="true" />}
      <span>
        <strong>{group.title}</strong>
        <small>{[group.subtitle, countLabel(group.count)].filter(Boolean).join(' · ')}</small>
      </span>
    </button>
  )
})

const TABS = [
  { id: 'queue', label: 'Cola' },
  { id: 'artist', label: 'Artistas' },
  { id: 'album', label: 'Álbumes' },
]

// Requiere `queue` y `onQueueSelect` estables entre renders para que `memo` sirva.
export const PlayerQueue = memo(function PlayerQueue({ activeIndex = null, activeTrackId = null, onAlbumSelect, onArtistSelect, onQueueSelect, queue }) {
  const [tab, setTab] = useState('queue')
  // Solo se agrupa la pestaña abierta, y solo cuando cambia la cola.
  const groups = useMemo(() => (tab === 'queue' ? null : groupQueue(queue, tab)), [queue, tab])
  const activeSong = activeIndex !== null ? queue[activeIndex] : queue.find((item) => item.id === activeTrackId)
  const activeKey = groups && activeSong ? groupQueue([activeSong], tab)[0]?.key : null
  const onOpen = tab === 'album' ? onAlbumSelect : onArtistSelect
  // Una cola de miles de canciones (se reproduce «Música que me gusta» entera) montaba una fila de ~10 nodos por canción:
  // 63 000 nodos en el panel, con recálculos de estilo de ~300 ms en cada actualización del tiempo. Solo se montan las visibles.
  const rowsRef = useRef(null)
  const rows = useWindowedRows({ count: queue.length, enabled: tab === 'queue' && shouldWindow({ count: queue.length }), listRef: rowsRef })
  const visibleQueue = rows.isWindowed ? queue.slice(rows.start, rows.end) : queue

  return (
    <section className="player-dock__queue" aria-labelledby="player-queue-title">
      <div className="player-dock__tabs" role="tablist" aria-label="Contenido del reproductor">
        {TABS.map(({ id, label }) => (
          <button
            className={`player-dock__tab${tab === id ? ' player-dock__tab--active' : ''}`}
            type="button"
            role="tab"
            aria-selected={tab === id}
            key={id}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <h2 id="player-queue-title" className="sr-only">{tab === 'queue' ? 'Cola de reproducción' : tab === 'album' ? 'Álbumes de la cola' : 'Artistas de la cola'}</h2>
      <div className="player-dock__queue-list" ref={queueScrollbarRef} role="tabpanel">
        {groups
          ? groups.length
            ? groups.map((group) => <QueueGroupItem group={group} isActive={group.key === activeKey} key={group.key} kind={tab} onOpen={onOpen} />)
            : <p className="player-dock__queue-empty">{tab === 'album' ? 'Las canciones de la cola no indican álbum.' : 'Las canciones de la cola no indican artista.'}</p>
          : (
            <div className="player-dock__queue-rows" ref={rowsRef} style={rows.isWindowed ? { paddingTop: rows.paddingTop, paddingBottom: rows.paddingBottom } : undefined}>
              {visibleQueue.map((item, offset) => {
                const index = (rows.isWindowed ? rows.start : 0) + offset
                const isActive = activeIndex === index || (activeIndex === null && item.id === activeTrackId)

                return (
                  <QueueItem
                    index={index}
                    isActive={isActive}
                    item={item}
                    key={item.id}
                    onSelect={onQueueSelect}
                  />
                )
              })}
            </div>
          )}
      </div>
    </section>
  )
})

export function PlayerPanelToggleIcon({ collapsed }) {
  return (
    <svg width="1em" height="1em" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M0 0h24v24H0z" fill="none" />
      <path
        fill="currentColor"
        d={collapsed
          ? 'M11.28 9.53L8.81 12l2.47 2.47a.749.749 0 0 1-.326 1.275.75.75 0 0 1-.734-.215l-3-3a.75.75 0 0 1 0-1.06l3-3a.749.749 0 0 1 1.275.326.75.75 0 0 1-.215.734'
          : 'M7.22 14.47L9.69 12 7.22 9.53a.749.749 0 0 1 .326-1.275.75.75 0 0 1 .734.215l3 3a.75.75 0 0 1 0 1.06l-3 3a.75.75 0 0 1-1.042-.018.75.75 0 0 1-.018-1.042'}
      />
      <path
        fill="currentColor"
        d="M3.75 2h16.5c.966 0 1.75.784 1.75 1.75v16.5A1.75 1.75 0 0 1 20.25 22H3.75A1.75 1.75 0 0 1 2 20.25V3.75C2 2.784 2.784 2 3.75 2M3.5 3.75v16.5c0 .138.112.25.25.25H15v-17H3.75a.25.25 0 0 0-.25.25m13 16.75h3.75a.25.25 0 0 0 .25-.25V3.75a.25.25 0 0 0-.25-.25H16.5Z"
      />
    </svg>
  )
}

export function VolumeControl({ expanded, onExpandedChange, onVolumeChange, volume }) {
  const Icon = volume === 0 ? VolumeX : Volume2
  const closeTimerRef = useRef(null)
  const [hoverOpen, setHoverOpen] = useState(false)
  const open = expanded || hoverOpen

  useEffect(() => () => clearTimeout(closeTimerRef.current), [])

  function openFromPointer() {
    clearTimeout(closeTimerRef.current)
    setHoverOpen(true)
  }

  function closeFromPointer() {
    clearTimeout(closeTimerRef.current)
    closeTimerRef.current = setTimeout(() => setHoverOpen(false), 320)
  }

  return (
    <div
      className={`volume-control${open ? ' volume-control--open' : ''}${expanded ? ' volume-control--pinned' : ''}`}
      onPointerEnter={openFromPointer}
      onPointerLeave={closeFromPointer}
    >
      <input
        className="volume-control__level"
        type="range"
        min="0"
        max="100"
        value={volume}
        aria-label="Volumen"
        onChange={(event) => onVolumeChange(Number(event.target.value))}
        style={{ '--volume-level': `${volume}%` }}
      />
      <button
        className="volume-control__button"
        type="button"
        aria-expanded={expanded}
        aria-label={expanded ? 'Cerrar control de volumen' : 'Mantener control de volumen abierto'}
        title={expanded ? 'Cerrar control de volumen' : 'Mantener control de volumen abierto'}
        onClick={() => onExpandedChange(!expanded)}
      >
        <Icon size={20} strokeWidth={1.7} aria-hidden="true" />
      </button>
    </div>
  )
}

export function CompactTrackTicker({ artist, onExpand, title }) {
  const viewportRef = useRef(null)
  const textRef = useRef(null)
  const [overflow, setOverflow] = useState(0)
  const text = [title, artist].filter(Boolean).join(' — ')

  useEffect(() => {
    const viewport = viewportRef.current
    const tickerText = textRef.current
    if (!viewport || !tickerText) return undefined

    function measureOverflow() {
      setOverflow(Math.max(0, tickerText.scrollHeight - viewport.clientHeight))
    }

    measureOverflow()
    const resizeObserver = new ResizeObserver(measureOverflow)
    resizeObserver.observe(viewport)
    resizeObserver.observe(tickerText)
    return () => resizeObserver.disconnect()
  }, [])

  const isOverflowing = overflow > 2
  const duration = Math.max(7, overflow / 14 + 4)

  return (
    <button
      className={`player-dock__compact-ticker${isOverflowing ? ' player-dock__compact-ticker--scrolling' : ''}`}
      type="button"
      ref={viewportRef}
      aria-label={`Desplegar reproductor: ${text}`}
      title="Desplegar reproductor"
      onClick={onExpand}
      style={{
        '--ticker-distance': `${overflow}px`,
        '--ticker-duration': `${duration}s`,
      }}
    >
      <span ref={textRef} aria-hidden="true">
        <span className="player-dock__compact-title">{title}</span>
        {artist && <span> — {artist}</span>}
      </span>
    </button>
  )
}

export function CompactPlaybackTime({ currentTime, duration }) {
  const label = `${formatTime(currentTime)} / ${formatTime(duration)}`

  return <div className="player-dock__compact-time" aria-label={`Progreso: ${label}`}>{label}</div>
}

export function CompactNowPlaying({ analyser, currentTime, duration, hasAudio, isPlaying, onExpand, onNext, onPrevious, onTogglePlayback, track }) {
  return (
    <div className="player-dock__compact-now-playing">
      <img className="player-dock__compact-now-playing-artwork" src={track.artwork} alt="" fetchPriority="high" decoding="async" />
      <CompactTransport
        hasAudio={hasAudio}
        isPlaying={isPlaying}
        onNext={onNext}
        onPrevious={onPrevious}
        onTogglePlayback={onTogglePlayback}
      />
      <div className="player-dock__compact-visuals spectrum-zone">
        <CompactPlaybackTime currentTime={currentTime} duration={duration} />
        <CompactTrackTicker key={track.id} artist={track.artist} onExpand={onExpand} title={track.title} />
        <div className="player-dock__compact-spectrum">
          <VerticalSpectrum analyser={analyser} playing={isPlaying} width={28} span={0.97} />
        </div>
      </div>
    </div>
  )
}

export function CompactTransport({ hasAudio, isPlaying, onNext, onPrevious, onTogglePlayback }) {
  return (
    <div className="player-dock__compact-transport" aria-label="Controles de reproducción">
      <button type="button" aria-label="Anterior" title="Anterior" onClick={onPrevious}>
        <SkipBack size={13} fill="currentColor" aria-hidden="true" />
      </button>
      <button
        className="player-dock__compact-play"
        type="button"
        aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
        title={hasAudio ? (isPlaying ? 'Pausar' : 'Reproducir') : 'Audio no disponible'}
        disabled={!hasAudio}
        onClick={onTogglePlayback}
      >
        {isPlaying
          ? <Pause size={13} fill="currentColor" aria-hidden="true" />
          : <Play size={13} fill="currentColor" aria-hidden="true" />}
      </button>
      <button type="button" aria-label="Siguiente" title="Siguiente" onClick={onNext}>
        <SkipForward size={13} fill="currentColor" aria-hidden="true" />
      </button>
    </div>
  )
}

export function PlayerDiscoveryLoader() {
  return (
    <div className="player-discovery-loader" role="status" aria-live="polite">
      <p>Preparando tu descubrimiento</p>
      <div className="player-discovery-loader__spinner-container" aria-hidden="true">
        <div className="player-discovery-loader__spinner" />
      </div>
      <span>Estamos mezclando canciones para ti</span>
    </div>
  )
}
