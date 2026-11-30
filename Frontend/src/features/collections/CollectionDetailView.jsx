import { ArrowDown, ArrowLeft, ArrowUp, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { groupTracksByDisc } from '../../lib/tracks.js'
import { useArtworkAccent } from '../adaptive-theme/useArtworkAccent.js'
import { shuffled } from '../youtube/queueOps.js'
import { filterSongs } from './collectionSearch.js'
import CollectionSummary from './componentes/CollectionSummary.jsx'
import CollectionTrackList from './componentes/CollectionTrackList.jsx'
import useActiveTrackArrow from './hooks/useActiveTrackArrow.js'

function CollectionDetailView({
  collection,
  addedAt,
  table = false,
  collectionFavorite = false,
  likedSongIds,
  onAddToPlaylist,
  onAlbumSelect,
  onArtistSelect,
  onBack,
  onDelete,
  onDownloadCollection,
  onEdit,
  onMoveSong,
  onPlaybackToggle,
  onShuffle,
  onSongIntent,
  onSongSelect,
  onToggleFavorite,
  onToggleCollectionFavorite,
  onTogglePinned,
  renderTrackActions,
  extras,
  selectedSongId,
  selectedSongAlbumId,
  selectedSongPlaying,
  selectedSongSource,
  songs,
}) {
  const showsTrackArtwork = collection.kind === 'Playlist'
  // La búsqueda solo filtra la vista; no se ofrece en playlists reordenables porque arrastrar sobre una lista filtrada movería canciones equivocadas.
  const [query, setQuery] = useState('')
  const searchable = !onMoveSong && songs.length > 1
  const searching = searchable && query.trim().length > 0
  const visibleSongs = searching ? filterSongs(songs, query) : songs
  const selectedSongBelongsToCollection = songs.some((song) => (
    song.id === selectedSongId
      && (!selectedSongSource || selectedSongSource === (song.source === 'youtube' ? 'youtube' : 'local'))
      && (!selectedSongAlbumId || song.albumId === selectedSongAlbumId)
  ))
  const collectionIsPlaying = selectedSongBelongsToCollection && selectedSongPlaying
  const collectionIsSaved = onTogglePinned ? Boolean(collection.pinned) : collectionFavorite
  const isAlbum = collection.kind === 'Álbum'
  // Con miles de canciones estos cálculos son O(n): solo se rehacen si cambia la lista.
  const trackGroups = useMemo(() => (isAlbum ? groupTracksByDisc(songs) : [{ discNumber: 1, tracks: songs }]), [isAlbum, songs])
  const showsDiscHeadings = collection.kind === 'Álbum' && trackGroups.length > 1 && !searching
  const shownGroups = searching ? [{ discNumber: 1, tracks: visibleSongs }] : trackGroups
  const albumTrackNumbers = useMemo(() => new Map(
    trackGroups.flatMap((group) => group.tracks).map((song, index) => [song.id, index + 1]),
  ), [trackGroups])
  const selectedSong = songs.find((song) => (
    song.id === selectedSongId
      && (!selectedSongSource || selectedSongSource === (song.source === 'youtube' ? 'youtube' : 'local'))
      && (!selectedSongAlbumId || song.albumId === selectedSongAlbumId)
  ))
  const activeTrack = useActiveTrackArrow({
    selectedSongAlbumId,
    selectedSongBelongsToCollection,
    selectedSongId,
    songs,
  })

  function toggleCollectionPlayback() {
    if (!songs.length) return
    if (selectedSongBelongsToCollection) {
      onPlaybackToggle?.()
      return
    }
    onSongSelect(songs[0].id, { contextSong: songs[0], contextSongs: songs })
  }

  // Aleatorio: la pantalla puede dar su propio mezclado (YouTube); si no, se manda la lista ya mezclada como contexto.
  function shuffleCollection() {
    if (!songs.length) return
    if (onShuffle) {
      onShuffle()
      return
    }
    const order = shuffled(songs)
    onSongSelect(order[0].id, { contextSong: order[0], contextSongs: order })
  }

  function downloadCollection() {
    const downloadable = songs.filter((song) => song.audioUrl)
    if (!downloadable.length) return
    const lines = downloadable.flatMap((song) => [
      `#EXTINF:${song.durationSeconds},${song.artist} - ${song.title}`,
      new URL(song.audioUrl, window.location.href).href,
    ])
    const downloadUrl = URL.createObjectURL(new Blob([`#EXTM3U\n${lines.join('\n')}\n`], { type: 'audio/x-mpegurl' }))
    const link = document.createElement('a')
    const fileName = collection.title.toLocaleLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')
    link.href = downloadUrl
    link.download = `${fileName || 'coleccion'}.m3u`
    link.click()
    URL.revokeObjectURL(downloadUrl)
  }

  async function shareCollection() {
    const shareData = { title: collection.title, text: `${collection.title} · ${collection.artist}`, url: window.location.href }
    if (navigator.share) {
      try { await navigator.share(shareData) } catch { /* The user closed the native share sheet. */ }
      return
    }
    await navigator.clipboard?.writeText(shareData.url)
  }

  const summaryCollection = {
    ...collection,
    onArtistSelect: collection.artistId && onArtistSelect ? () => onArtistSelect(collection.artistId) : null,
  }
  const artworkAccent = useArtworkAccent(collection.artwork)
  const pageStyle = collection.artwork
    ? { '--collection-artwork': `url("${collection.artwork}")`, ...(artworkAccent ? { '--collection-accent': artworkAccent } : {}) }
    : undefined

  return (
    <section className={`collection-detail${showsTrackArtwork ? ' collection-detail--playlist' : ''}`} style={pageStyle} aria-labelledby="collection-detail-title">
      <div className="collection-detail__ambient" aria-hidden="true" />
      {onBack && <button className="collection-detail__back" type="button" aria-label="Volver al apartado anterior" title="Volver" onClick={onBack}><ArrowLeft size={21} strokeWidth={1.9} aria-hidden="true" /></button>}
      <CollectionSummary
        canDownload={Boolean(onDownloadCollection || songs.some((song) => song.audioUrl))}
        collection={summaryCollection}
        collectionIsPlaying={collectionIsPlaying}
        collectionIsSaved={collectionIsSaved}
        extras={extras}
        onDelete={onDelete}
        onDownloadCollection={onDownloadCollection ?? downloadCollection}
        onEdit={onEdit}
        onShare={shareCollection}
        onShuffle={shuffleCollection}
        onToggleCollectionFavorite={onToggleCollectionFavorite}
        onTogglePinned={onTogglePinned}
        onTogglePlayback={toggleCollectionPlayback}
        showsTrackArtwork={showsTrackArtwork}
        songs={songs}
      />
      {searchable && (
        <label className="collection-detail__search">
          <Search size={17} strokeWidth={1.9} aria-hidden="true" />
          <span className="sr-only">Buscar en {collection.kind === 'Álbum' ? 'este álbum' : 'esta playlist'}</span>
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Buscar en ${collection.kind === 'Álbum' ? 'este álbum' : 'esta playlist'}`} autoComplete="off" />
        </label>
      )}
      <CollectionTrackList
        addedAt={addedAt}
        table={table}
        activeTrackRef={activeTrack.activeTrackRef}
        albumTrackNumbers={albumTrackNumbers}
        likedSongIds={likedSongIds}
        metricsRef={activeTrack.metricsRef}
        onAddToPlaylist={onAddToPlaylist}
        onAlbumSelect={onAlbumSelect}
        onArtistSelect={onArtistSelect}
        onMoveSong={onMoveSong}
        onPlaybackToggle={onPlaybackToggle}
        onSongIntent={onSongIntent}
        onSongSelect={onSongSelect}
        onToggleFavorite={onToggleFavorite}
        renderTrackActions={renderTrackActions}
        selectedSongAlbumId={selectedSongAlbumId}
        selectedSongId={selectedSongId}
        selectedSongPlaying={selectedSongPlaying}
        selectedSongSource={selectedSongSource}
        showsDiscHeadings={showsDiscHeadings}
        emptyState={searching ? { title: 'Sin resultados', text: `Ninguna canción coincide con «${query.trim()}».` } : undefined}
        showsTrackArtwork={showsTrackArtwork}
        songs={visibleSongs}
        trackGroups={shownGroups}
        tracksRef={activeTrack.tracksRef}
      />
      {selectedSong && createPortal(
        <button className={`collection-detail__active-track-arrow${activeTrack.direction ? ' collection-detail__active-track-arrow--visible' : ''}`} type="button" aria-label="Ir a la posición de la canción seleccionada" title="Ir a la canción seleccionada" ref={activeTrack.arrowRef} onClick={activeTrack.scrollToActiveTrack}>
          {activeTrack.direction === 'down' ? <ArrowDown size={21} strokeWidth={2.2} aria-hidden="true" /> : <ArrowUp size={21} strokeWidth={2.2} aria-hidden="true" />}
        </button>,
        document.body,
      )}
    </section>
  )
}

export default CollectionDetailView
