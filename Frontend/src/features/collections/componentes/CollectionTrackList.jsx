import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import { restrictToFirstScrollableAncestor, restrictToVerticalAxis } from '@dnd-kit/modifiers'
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { Clock3, ListPlus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { attachOverlayScrollbar } from '../../../lib/overlayScrollbar.js'
import useStableCallback from '../hooks/useStableCallback.js'
import useWindowedRows,{ findScrollParent } from '../hooks/useWindowedRows.js'
import { shouldWindow } from '../hooks/windowMath.js'
import FilaCancionOrdenable from './FilaCancionOrdenable.jsx'
import './track-table.css'

const dragModifiers = [restrictToFirstScrollableAncestor, restrictToVerticalAxis]

export default function CollectionTrackList({
  addedAt, table = false, activeTrackRef, albumTrackNumbers, emptyState, likedSongIds, metricsRef, onAddToPlaylist: addToPlaylistProp, onAlbumSelect: albumSelectProp, onArtistSelect: artistSelectProp,
  onMoveSong, onPlaybackToggle: playbackToggleProp, onSongIntent: songIntentProp, onSongSelect: songSelectProp, onToggleFavorite: toggleFavoriteProp, renderTrackActions, selectedSongAlbumId,
  selectedSongId, selectedSongPlaying, selectedSongSource, showsDiscHeadings, showsTrackArtwork, songs, trackGroups, tracksRef,
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const listRef = useRef(null)
  // Los padres pasan flechas en línea: sin esto, cualquier render suyo repintaría las miles de filas memoizadas.
  const onAddToPlaylist = useStableCallback(addToPlaylistProp)
  const onAlbumSelect = useStableCallback(albumSelectProp)
  const onArtistSelect = useStableCallback(artistSelectProp)
  const onPlaybackToggle = useStableCallback(playbackToggleProp)
  const onSongIntent = useStableCallback(songIntentProp)
  const onSongSelect = useStableCallback(songSelectProp)
  const onToggleFavorite = useStableCallback(toggleFavoriteProp)
  // renderTrackActions no se estabiliza: devuelve JSX que lee estado del padre; con una versión fija, una fila memoizada
  // conservaría el elemento de su primer render (con manejadores viejos). Si el padre lo recrea, las filas se repintan: es correcto.
  const [dragging, setDragging] = useState(false)

  // Barra de scroll visible (superpuesta) en el bloque de canciones de playlists y álbumes.
  useEffect(() => attachOverlayScrollbar(tracksRef?.current, { inset: 2, side: 'left' }), [tracksRef])

  // Listas largas: solo se montan las filas visibles (más un margen). Las cortas y las de álbumes
  // con varios discos se renderizan completas, como siempre.
  const windowed = shouldWindow({ count: songs.length, hasDiscHeadings: showsDiscHeadings })
  const rows = useWindowedRows({ count: songs.length, enabled: windowed, frozen: dragging, listRef })
  const visibleSongs = rows.isWindowed ? songs.slice(rows.start, rows.end) : songs
  // Sin ninguna fecha conocida (lista recién vista por Mysic) la columna "Fecha de adición" solo ocuparía sitio vacío:
  // se quita y su ancho pasa al título y al álbum.
  const hasDates = useMemo(() => Boolean(table && addedAt && songs.some((song) => addedAt(song.id))), [table, addedAt, songs])

  const isSelected = (song) => {
    const songSource = song.source === 'youtube' ? 'youtube' : 'local'
    return selectedSongId === song.id
      && (!selectedSongSource || selectedSongSource === songSource)
      && (!selectedSongAlbumId || selectedSongAlbumId === song.albumId)
  }
  const activeIndex = useMemo(() => (rows.isWindowed ? songs.findIndex(isSelected) : -1), [rows.isWindowed, songs, selectedSongId, selectedSongSource, selectedSongAlbumId])
  const itemIds = useMemo(() => songs.map((song) => song.trackKey ?? song.id), [songs])
  const reorderable = Boolean(onMoveSong)

  // La flecha "ir a la canción activa" no puede apoyarse en el nodo de la fila si esta no está montada:
  // en modo ventana calcula su posición con el índice y la altura de fila medida.
  useEffect(() => {
    if (!metricsRef) return undefined
    metricsRef.current = rows.isWindowed
      ? { activeIndex, list: () => listRef.current, pitch: rows.pitch, scroller: () => findScrollParent(listRef.current) }
      : null
    return () => { metricsRef.current = null }
  })

  function renderTrack(song, index) {
    const trackKey = song.trackKey ?? song.id
    const selected = isSelected(song)
    return (
      <FilaCancionOrdenable
        addedAt={table ? addedAt?.(song.id) ?? null : null}
        contextSongs={songs}
        displayTrackNumber={showsDiscHeadings ? albumTrackNumbers.get(song.id) : null}
        index={index}
        isLiked={Boolean(likedSongIds?.has(song.id))}
        isPlaying={Boolean(selected && selectedSongPlaying)}
        isSelected={selected}
        key={trackKey}
        onAddToPlaylist={onAddToPlaylist}
        onAlbumSelect={onAlbumSelect}
        onArtistSelect={onArtistSelect}
        onPlaybackToggle={onPlaybackToggle}
        onSongIntent={onSongIntent}
        onSongSelect={onSongSelect}
        onToggleFavorite={onToggleFavorite}
        nodeRef={selected ? activeTrackRef : null}
        reorderable={reorderable}
        renderTrackActions={renderTrackActions}
        song={song}
        variant={table ? 'table' : showsTrackArtwork ? 'playlist' : 'album'}
      />
    )
  }

  const list = (
    <ol
      className="collection-detail__track-list"
      ref={listRef}
      style={rows.isWindowed ? { paddingTop: rows.paddingTop, paddingBottom: rows.paddingBottom } : undefined}
    >
      {showsDiscHeadings
        ? trackGroups.map((group) => <li className="collection-detail__disc" key={group.discNumber}><h2>Disco {group.discNumber}</h2><ol className="collection-detail__disc-tracks">{group.tracks.map(renderTrack)}</ol></li>)
        : visibleSongs.map((song, offset) => renderTrack(song, rows.start + offset))}
    </ol>
  )
  // dnd-kit solo se monta si la lista se puede reordenar: en «Música que me gusta» y los álbumes no hace falta
  // un contexto de arrastre con 6 000 destinos registrados.
  const content = trackGroups.flatMap((group) => group.tracks).length > 0 ? (reorderable ? (
    <DndContext
      collisionDetection={closestCenter}
      modifiers={dragModifiers}
      sensors={sensors}
      onDragStart={() => setDragging(true)}
      onDragCancel={() => setDragging(false)}
      onDragEnd={({ active, over }) => {
        setDragging(false)
        if (over && active.id !== over.id) onMoveSong?.(active.id, over.id)
      }}
    >
      <SortableContext items={itemIds} strategy={verticalListSortingStrategy}>{list}</SortableContext>
    </DndContext>
  ) : list) : (
    <div className="collection-detail__empty"><ListPlus size={25} strokeWidth={1.6} aria-hidden="true" /><strong>{emptyState?.title ?? 'Todavía no hay canciones'}</strong><span>{emptyState?.text ?? 'Añade canciones para comenzar esta selección.'}</span></div>
  )

  // Cabecera de la tabla: en álbumes (número, título, duración) y en playlists en modo tabla (con álbum y fecha).
  const playlistHead = table && songs.length > 0 && (
    <div className="collection-detail__table-head collection-detail__table-head--table" aria-hidden="true">
      <span>#</span>
      <span />
      <span>Título</span>
      <span className="collection-detail__track-album">Álbum</span>
      <span className="collection-detail__track-date" title="Desde que Mysic empezó a seguir esta lista: YouTube no da la fecha real">Fecha de adición</span>
      <span />
      <Clock3 size={15} strokeWidth={1.8} />
    </div>
  )
  const tableHead = playlistHead || (!showsTrackArtwork && !onMoveSong && songs.length > 0 && (
    <div className="collection-detail__table-head" aria-hidden="true">
      <span>#</span>
      <span>Título</span>
      <span />
      <Clock3 size={15} strokeWidth={1.8} />
    </div>
  ))

  return <div className={`collection-detail__tracks${playlistHead && !hasDates ? ' collection-detail__tracks--no-dates' : ''}`} ref={tracksRef}>{tableHead}{content}</div>
}
