import { ArrowLeft, ChevronDown, Pause, Play } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import HomeRail from '../discovery/HomeRail.jsx'
import { ctxMenu } from '../youtube/contextMenuStore.js'
import '../youtube/library-view.css'
import { activeTabKey, buildArtistTabs, nextTabKey, splitReleases } from './artistTabs.js'
import './artist-songs.css'

function groupSongsByAlbum(songs) {
  const groups = new Map()
  songs.forEach((song) => {
    const key = song.albumId || `unreleased:${song.album || 'Sin álbum'}`
    if (!groups.has(key)) {
      groups.set(key, {
        artwork: song.artwork,
        id: song.albumId,
        songs: [],
        title: song.album || 'Sin álbum',
      })
    }
    groups.get(key).songs.push(song)
  })
  return [...groups.values()]
}

const plural = (count, one, many) => `${count.toLocaleString('es-ES')} ${count === 1 ? one : many}`

// Masonry: los lanzamientos tienen de 1 a 30 canciones; en una rejilla normal dejaban huecos. Cada bloque va a la
// columna más corta (el orden de lectura sigue siendo de izquierda a derecha), como el esquema de CSS masonry.
// La altura de un bloque se calcula con las medidas fijas de sus filas (sin medir el DOM, así no hay saltos de diseño).
const MIN_COLUMN = 340
const COLUMN_GAP = 36
const BLOCK_HEAD = 68 // portada de 56 px + separación
const ROW_HEIGHT = 42 // fila de canción + separación
const BLOCK_GAP = 40
// Cada lanzamiento enseña 3 canciones y la cuarta asoma a medias, con un desvanecido; el resto se despliega con la flecha.
const VISIBLE_SONGS = 3
const PEEK_ROWS = 0.8
const ALBUM_ROW_SLACK = 46 // alto máximo por fila al desplegar (>= ROW_HEIGHT): solo fija el tope de la animación

function useColumnCount(ref, active) {
  const [columns, setColumns] = useState(3)
  useLayoutEffect(() => {
    const node = ref.current
    if (!active || !node) return undefined
    const measure = () => setColumns(Math.max(1, Math.floor((node.clientWidth + COLUMN_GAP) / (MIN_COLUMN + COLUMN_GAP))))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [ref, active])
  return columns
}

function distributeIntoColumns(albums, count) {
  const columns = Array.from({ length: count }, () => ({ height: 0, items: [] }))
  albums.forEach((album, index) => {
    const shortest = columns.reduce((best, column) => (column.height < best.height ? column : best), columns[0])
    shortest.items.push({ album, index })
    // Se reparte con la altura PLEGADA: así desplegar un lanzamiento no recoloca los demás entre columnas.
    const rows = album.songs.length > VISIBLE_SONGS ? VISIBLE_SONGS + PEEK_ROWS : album.songs.length
    shortest.height += BLOCK_HEAD + rows * ROW_HEIGHT + BLOCK_GAP
  })
  return columns
}

// Tarjetas de HomeRail (las mismas del inicio y de la Biblioteca) para cada tipo de contenido.
const releaseYear = (release) => (release.releaseDate ? new Date(release.releaseDate).getUTCFullYear() : null)
const toReleaseCard = (release) => ({ artwork: release.artwork, id: release.id, meta: [release.subtitle, releaseYear(release)].filter(Boolean).join(' · '), title: release.title })
const toPlaylistCard = (item) => ({ artwork: item.thumbnail, id: item.id, meta: item.subtitle, title: item.title })
const toVideoCard = (video, fallbackArtist) => ({ artist: video.artist || fallbackArtist, artwork: video.artwork ?? video.thumbnail, badge: video.duration, id: video.id, title: video.title })

/** Una cuadrícula de tarjetas de la Biblioteca (HomeRail en modo `wrap`) para una pestaña. */
function CardGrid({ items, onItemContextMenu, onPlaybackToggle, onSelect, selectedId, selectedItemPlaying, title }) {
  return (
    <div className="home-page artist-videos-page">
      <HomeRail
        artworkSize={240}
        items={items}
        onItemContextMenu={onItemContextMenu}
        onPlaybackToggle={onPlaybackToggle}
        onSelect={onSelect}
        selectedId={selectedId}
        selectedItemPlaying={selectedItemPlaying}
        title={title}
        wrap
      />
    </div>
  )
}

/**
 * «Ver todo» de un artista o de un canal de YouTube. El encabezado es el de la Biblioteca (título y fila de pastillas)
 * y las pastillas dependen del contenido: Canciones, Álbumes, EP, Sencillos, Vídeos y Listas (ver artistTabs.js).
 * El servidor no dice si es un canal: `isChannel` viene de la página del artista y, sin ella, un canal sin música
 * oficial se reconoce porque sus vídeos nunca pertenecen a un álbum.
 */
function ArtistSongsView({
  artistName,
  isChannel = false,
  onAlbumSelect,
  onBack,
  onPlaybackToggle,
  onPlaylistSelect,
  onSongSelect,
  onVideoSelect,
  playlistShelves = [],
  releases = [],
  selectedSongId,
  selectedSongPlaying,
  songs,
  videos = [],
}) {
  const videosOnly = isChannel || (songs.length > 0 && songs.every((song) => !song.albumId))
  const albums = useMemo(() => (videosOnly ? [] : groupSongsByAlbum(songs)), [songs, videosOnly])
  const songsById = useMemo(() => new Map(songs.map((song) => [song.id, song])), [songs])
  const playlistItems = useMemo(() => {
    const seen = new Set()
    return playlistShelves.flatMap((shelf) => shelf.items).filter((item) => (seen.has(item.id) ? false : seen.add(item.id))).map(toPlaylistCard)
  }, [playlistShelves])
  const { albums: albumReleases, eps: epReleases, singles: singleReleases } = useMemo(() => splitReleases(releases), [releases])
  const tabs = useMemo(() => buildArtistTabs({ playlistCount: playlistItems.length, releases, songCount: songs.length, videoCount: videos.length, videosOnly }), [playlistItems.length, releases, songs.length, videos.length, videosOnly])
  const [chosenTab, setChosenTab] = useState(null)
  const activeTab = activeTabKey(tabs, chosenTab)
  const gridRef = useRef(null)
  const columnCount = useColumnCount(gridRef, activeTab === 'songs')
  const masonry = useMemo(() => distributeIntoColumns(albums, columnCount), [albums, columnCount])
  // Lanzamientos desplegados (por clave). Por defecto todos plegados.
  const [expanded, setExpanded] = useState(() => new Set())
  const toggleAlbum = (key) => setExpanded((current) => {
    const next = new Set(current)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })

  function selectSong(song) {
    if (song.id === selectedSongId) {
      onPlaybackToggle?.()
      return
    }
    onSongSelect(song.id)
  }

  function onTabsKeyDown(event) {
    const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!direction) return
    event.preventDefault()
    const key = nextTabKey(tabs, activeTab, direction)
    setChosenTab(key)
    requestAnimationFrame(() => document.getElementById(`artist-tab-${key}`)?.focus())
  }

  const songMenu = (item, event) => { const song = songsById.get(item.id); if (song?.source === 'youtube') ctxMenu('song', song)(event) }

  function renderPanel() {
    switch (activeTab) {
      case 'songs':
        return (
          <div className="artist-songs-masonry" ref={gridRef} style={{ '--cols': columnCount }}>
            {masonry.map((column, columnIndex) => (
              <div className="artist-songs-masonry__col" key={columnIndex}>
                {column.items.map(({ album, index }) => {
                  const headingId = `artist-songs-album-${index}`
                  const albumKey = album.id || album.title
                  const collapsible = album.songs.length > VISIBLE_SONGS
                  const open = !collapsible || expanded.has(albumKey)
                  const listId = `artist-songs-list-${index}`
                  return (
                    <section className="artist-songs-album" aria-labelledby={headingId} key={albumKey} style={{ '--i': Math.min(index, 10) }}>
                      <div className="artist-songs-album__header">
                        <img src={album.artwork} alt="" width="56" height="56" loading="lazy" decoding="async" />
                        <div className="artist-songs-album__titles">
                          <button id={headingId} type="button" disabled={!album.id} onClick={() => album.id && onAlbumSelect(album.id)}>{album.title}</button>
                          <small>{plural(album.songs.length, 'canción', 'canciones')}</small>
                        </div>
                        {collapsible && (
                          <button
                            className={`artist-songs-album__toggle${open ? ' artist-songs-album__toggle--open' : ''}`}
                            type="button"
                            aria-expanded={open}
                            aria-controls={listId}
                            aria-label={`${open ? 'Contraer' : 'Mostrar todas las canciones de'} ${album.title}`}
                            title={open ? 'Contraer' : `Mostrar las ${album.songs.length} canciones`}
                            onClick={() => toggleAlbum(albumKey)}
                          >
                            <ChevronDown size={19} strokeWidth={2} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                      <ol
                        className={`artist-songs-album__list${collapsible && !open ? ' artist-songs-album__list--collapsed' : ''}`}
                        id={listId}
                        style={{ '--as-full': `${album.songs.length * ALBUM_ROW_SLACK}px` }}
                      >
                        {album.songs.map((song, songIndex) => {
                          const selected = song.id === selectedSongId
                          const playing = selected && selectedSongPlaying
                          return (
                            // `inert` en las filas ocultas (y la de la mitad): no se pueden enfocar ni pulsar hasta desplegar.
                            <li className={`${selected ? 'is-active' : ''}${song.source === 'youtube' ? ' drag-mark' : ''}`} inert={collapsible && !open && songIndex >= VISIBLE_SONGS} key={song.id} onContextMenu={song.source === 'youtube' ? ctxMenu('song', song) : undefined}>
                              <button type="button" aria-label={`${playing ? 'Pausar' : 'Reproducir'} ${song.title}`} onClick={() => selectSong(song)}>
                                {playing ? <Pause size={13} fill="currentColor" aria-hidden="true" /> : <Play size={13} fill="currentColor" aria-hidden="true" />}
                                <span>{song.title}</span>
                              </button>
                              <small>{song.duration}</small>
                            </li>
                          )
                        })}
                      </ol>
                    </section>
                  )
                })}
              </div>
            ))}
          </div>
        )
      case 'videos': {
        // Canal: sus vídeos son las «canciones». Artista: los vídeos de su página (que se reproducen en su propia lista).
        const source = videosOnly ? songs : videos
        return (
          <CardGrid
            items={source.map((video) => toVideoCard(video, artistName))}
            onItemContextMenu={songMenu}
            onPlaybackToggle={onPlaybackToggle}
            onSelect={(id) => {
              if (videosOnly) { const song = songsById.get(id); if (song) selectSong(song) }
              else onVideoSelect?.(id)
            }}
            selectedId={selectedSongId}
            selectedItemPlaying={selectedSongPlaying}
            title="Vídeos"
          />
        )
      }
      case 'albums': return <CardGrid items={albumReleases.map(toReleaseCard)} onSelect={onAlbumSelect} title="Álbumes" />
      case 'eps': return <CardGrid items={epReleases.map(toReleaseCard)} onSelect={onAlbumSelect} title="EP" />
      case 'singles': return <CardGrid items={singleReleases.map(toReleaseCard)} onSelect={onAlbumSelect} title="Sencillos" />
      case 'playlists': return <CardGrid items={playlistItems} onSelect={onPlaylistSelect} title="Listas" />
      default: return <p className="artist-songs-page__empty" role="status">No hay contenido disponible en este momento.</p>
    }
  }

  return (
    <article className={`artist-songs-page${videosOnly ? ' artist-songs-page--videos' : ''}`} aria-labelledby="artist-songs-page-title">
      {/* Misma clase (y misma posición) que la flecha de volver de la página del artista. */}
      <button className="collection-detail__back" type="button" aria-label={videosOnly ? 'Volver al canal' : 'Volver al artista'} title="Volver" onClick={onBack}>
        <ArrowLeft size={21} strokeWidth={1.9} aria-hidden="true" />
      </button>

      {/* Encabezado reciclado de la Biblioteca: título y fila de pastillas (clases de library-view.css). */}
      <header className="artist-songs-page__header">
        <div className="lib-page__head">
          <h1 className="lib-page__title" id="artist-songs-page-title">{artistName}</h1>
        </div>
        {tabs.length > 0 && (
          <div className="lib-page__row">
            <div className="lib-tabs" role="tablist" aria-label={`Contenido de ${artistName}`} onKeyDown={onTabsKeyDown}>
              {tabs.map((tab) => (
                <button
                  aria-controls="artist-tab-panel"
                  aria-selected={tab.key === activeTab}
                  id={`artist-tab-${tab.key}`}
                  key={tab.key}
                  role="tab"
                  tabIndex={tab.key === activeTab ? 0 : -1}
                  type="button"
                  onClick={() => setChosenTab(tab.key)}
                >
                  {tab.label}
                  <span className="lib-tabs__count">{tab.count.toLocaleString('es-ES')}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </header>

      <div className="artist-songs-page__panel" id="artist-tab-panel" key={activeTab} role="tabpanel" aria-labelledby={activeTab ? `artist-tab-${activeTab}` : undefined}>
        {renderPanel()}
      </div>
    </article>
  )
}

export default ArtistSongsView
