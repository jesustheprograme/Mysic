import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { runDockTransition } from '../../lib/dockTransition.js'
import { attachOverlayScrollbar } from '../../lib/overlayScrollbar.js'
import '../../styles/home.css'
import { Download, LoaderCircle, Trash2 } from 'lucide-react'
import AppHeader from '../../components/AppHeader.jsx'
import ContentTopbar from '../../components/ContentTopbar.jsx'
import PinsShelf from '../pins/PinsShelf.jsx'
import AppSidebar from '../../components/AppSidebar.jsx'
import AlbumView from '../collections/AlbumView.jsx'
import ArtistView from '../collections/ArtistView.jsx'
import PlaylistEditorModal from '../playlists/PlaylistEditorModal.jsx'
import PlaylistPickerModal from '../playlists/PlaylistPickerModal.jsx'
import SpotifyImportModal from '../link/SpotifyImportModal.jsx'
import { importPill, spotifyImport, useSpotifyImport } from '../link/spotifyImportStore.js'
import { showToast } from '../youtube/toast.js'
import { ratingSync } from '../youtube/ratingSync.js'
import PlaylistView from '../playlists/PlaylistView.jsx'
import { getPlaylistTrackCount, getPlaylistTracks, resolvePlaylistSongs } from '../playlists/playlistTracks.js'
import HomeDiscoveryPrompt from './HomeDiscoveryPrompt.jsx'
import HomeRail from './HomeRail.jsx'
import HomeSkeleton from './HomeSkeleton.jsx'
import SectionRoute from './SectionRoute.jsx'
import SongList from './SongList.jsx'
import {
  listenToMiniPlayerCommands,
  claimMiniPlayer,
  ownsMiniPlayer,
  publishPlaybackState,
} from '../mini-player/playerBridge.ts'
import { openMiniPlayerWindow } from '../mini-player/openMiniPlayerWindow.tsx'
import { catalogApi } from '../../lib/api.js'
import { canImportMusic } from '../music-import/musicImportAccess.js'
import { canSeeLegacyMysic, sectionAllowed } from './legacyAccess.js'
import useLocalDownloads from '../offline/useLocalDownloads.js'
import { useDownloads } from '../youtube/hooks/useDownloads.js'
import { useYoutubeFavorites } from '../youtube/hooks/useYoutubeFavorites.js'
import { adaptSong } from '../youtube/lib/adapters.js'
import { recordPlayInStorage, setPlayHistoryOwner } from '../youtube/playHistory.js'
import { noteSongPlay } from '../youtube/recentListens.js'
import { sidebarViewFor } from './utilidades/sidebarView.js'
import { EMPTY_LIBRARY_SUMMARY, LIBRARY_SUMMARY_EVENT, readLibrarySummary } from '../youtube/librarySummary.js'

const MusicImportView = lazy(() => import('../music-import/MusicImportView.jsx'))
const NewArtistSpotlight = lazy(() => import('./NewArtistSpotlight.jsx'))
const PlayerDock = lazy(() => import('../../components/PlayerDock.jsx'))
const YoutubeView = lazy(() => import('../youtube/YoutubeView.jsx'))
import {
  createAlbumItems,
  createArtistItems,
  DEFAULT_SECTION,
  getAlbumIdFromHash,
  getArtistIdFromHash,
  getFollowingSongs,
  getPlaybackQueue,
  getRelativePlaybackSong,
  getPlaylistIdFromHash,
  getSectionFromHash,
  rememberRouteHash,
  resolvePlaybackSongs,
  restoreLastRoute,
  sectionHashes,
  shuffleSongs,
} from './utilidades/navegacionDescubrimiento.js'

function useSongPreview(disabled) {
  const [preview, setPreview] = useState(null)
  const audioRef = useRef(null)
  const unlockedRef = useRef(false)
  const itemIdRef = useRef(null)
  const timerRef = useRef(null)

  useEffect(() => {
    const audio = new Audio()
    const clearPreview = () => {
      itemIdRef.current = null
      setPreview(null)
    }
    const removeUnlockListeners = () => {
      document.removeEventListener('click', unlockAudio, true)
      document.removeEventListener('keydown', unlockAudio, true)
    }
    const unlockAudio = () => {
      if (unlockedRef.current || !audio.src) return
      audio.volume = 0
      audio.play().then(() => {
        audio.pause()
        audio.currentTime = 0
        audio.volume = 0.35
        unlockedRef.current = true
        removeUnlockListeners()
      }).catch(() => { audio.volume = 0.35 })
    }

    audio.preload = 'metadata'
    audio.addEventListener('ended', clearPreview)
    document.addEventListener('click', unlockAudio, true)
    document.addEventListener('keydown', unlockAudio, true)
    audioRef.current = audio
    return () => {
      clearTimeout(timerRef.current)
      itemIdRef.current = null
      audio.pause()
      audio.removeEventListener('ended', clearPreview)
      removeUnlockListeners()
      audio.removeAttribute('src')
      audio.load()
      audioRef.current = null
    }
  }, [])

  function startPreview(item) {
    const audio = audioRef.current
    if (disabled || !audio || !item.audioUrl || itemIdRef.current === item.id) return
    clearTimeout(timerRef.current)
    audio.pause()
    itemIdRef.current = item.id
    setPreview({ itemId: item.id, status: 'loading' })
    timerRef.current = setTimeout(async () => {
      if (itemIdRef.current !== item.id) return
      if (audio.src !== new URL(item.audioUrl, window.location.href).href) {
        audio.src = item.audioUrl
        audio.load()
      }
      audio.currentTime = 0
      audio.volume = 0.35
      try {
        await audio.play()
        if (itemIdRef.current === item.id) setPreview({ itemId: item.id, status: 'playing' })
      } catch {
        if (itemIdRef.current === item.id) {
          itemIdRef.current = null
          setPreview(null)
        }
      }
    }, 3000)
  }

  function stopPreview() {
    const audio = audioRef.current
    clearTimeout(timerRef.current)
    itemIdRef.current = null
    setPreview(null)
    if (!audio) return
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
  }

  return { preview, startPreview, stopPreview }
}

function usePlaylistActions({
  activePlaylist, createPlaylist, navigateTo, navigateToPlaylist,
  onDeletePlaylist, onSetTrackInPlaylist, onUpdatePlaylist, setActivePlaylistId,
  setPlaylistPickerSong,
}) {
  const [playlistEditor, setPlaylistEditor] = useState(null)

  function openCreatePlaylist(pendingSong = null) {
    setPlaylistPickerSong(null)
    setPlaylistEditor({ mode: 'create', initialPlaylist: null, pendingSong })
  }

  function openEditPlaylist(playlist) {
    const target = playlist?.id ? playlist : activePlaylist
    if (target) setPlaylistEditor({ mode: 'edit', initialPlaylist: target, pendingSong: null })
  }

  async function savePlaylist(details) {
    if (!playlistEditor) return
    if (playlistEditor.mode === 'create') {
      const playlistId = await createPlaylist(details)
      if (!playlistId) return
      const pendingSong = playlistEditor.pendingSong
      if (pendingSong?.id) await onSetTrackInPlaylist(playlistId, pendingSong, true)
      setPlaylistEditor(null)
      navigateToPlaylist(playlistId)
      return
    }
    const updated = await onUpdatePlaylist(playlistEditor.initialPlaylist.id, details)
    if (updated) setPlaylistEditor(null)
  }

  function togglePlaylistPinned(playlist) {
    const target = playlist?.id ? playlist : activePlaylist
    if (target) onUpdatePlaylist(target.id, { pinned: !target.pinned })
  }

  async function deletePlaylist(playlist) {
    const deleted = await onDeletePlaylist?.(playlist.id)
    if (!deleted) return false
    setActivePlaylistId(null)
    navigateTo('playlists')
    return true
  }

  return { deletePlaylist, openCreatePlaylist, openEditPlaylist, playlistEditor, savePlaylist, setPlaylistEditor, togglePlaylistPinned }
}

function useSongSelection({
  autoSpotlightBlockedRef, discoveryLoadingTimerRef, onSongSelect,
  setDiscoveryLoading, setDiscoveryMix, setPlayerAnimationNonce, setPlayerFadeInNonce,
  setPlaybackOwner, setSelectedSongContext, setSelectedSongPlaying, songs, stopPreview,
}) {
  function selectSong(songId, {
    animatePlayer = true,
    contextSong = null,
    contextSongs = null,
    fadeIn = false,
    preserveDiscoveryMix = false,
  } = {}) {
    if (songId !== null) autoSpotlightBlockedRef.current = true
    if (songId !== null) setPlaybackOwner('local')
    clearTimeout(discoveryLoadingTimerRef.current)
    setDiscoveryLoading(false)
    if (contextSongs) setDiscoveryMix(contextSongs)
    else if (!preserveDiscoveryMix) setDiscoveryMix([])
    setSelectedSongContext(contextSong?.id === songId ? contextSong : null)
    stopPreview()
    setSelectedSongPlaying(false)
    if (songId !== null && animatePlayer) setPlayerAnimationNonce((nonce) => nonce + 1)
    if (songId !== null && fadeIn) setPlayerFadeInNonce((nonce) => nonce + 1)
    onSongSelect(songId)
  }

  function startWeeklyDiscovery() {
    const weeklyMix = shuffleSongs(songs)
    const firstSong = weeklyMix[0]
    if (!firstSong) return
    autoSpotlightBlockedRef.current = true
    setPlaybackOwner('local')
    clearTimeout(discoveryLoadingTimerRef.current)
    stopPreview()
    setDiscoveryMix(weeklyMix)
    setSelectedSongContext(null)
    setDiscoveryLoading(false)
    setSelectedSongPlaying(false)
    setPlayerAnimationNonce((nonce) => nonce + 1)
    onSongSelect(firstSong.id)
  }

  return { selectSong, startWeeklyDiscovery }
}

function useMiniPlayerCommandListener({ onNext, onPrevious, onSelect }) {
  const handleCommand = useEffectEvent((command) => {
    if (!ownsMiniPlayer('mysic')) return
    if (command.type === 'next') return onNext()
    if (command.type === 'previous') return onPrevious()
    if (command.type === 'select') onSelect(command.songId)
  })

  useEffect(() => {
    let unlisten = () => {}
    let disposed = false
    listenToMiniPlayerCommands(handleCommand).then((cleanup) => {
      if (disposed) cleanup()
      else unlisten = cleanup
    })
    return () => {
      disposed = true
      unlisten()
    }
  }, [])
}

function useDiscoveryNavigation({
  activeSection, autoSpotlightBlockedRef, mayImportMusic, maySeeLegacy, setActiveAlbumId, setActiveArtistId,
  setActivePlaylistId, setActiveSection, setYoutubeVisited,
}) {
  function pushHash(nextHash, fallbackHash) {
    if (window.location.hash !== nextHash) {
      window.history.pushState({ previousAppHash: window.location.hash || fallbackHash }, '', nextHash)
    }
    rememberRouteHash(nextHash)
  }

  function resetDetailIds() {
    setActiveAlbumId(null)
    setActiveArtistId(null)
    setActivePlaylistId(null)
  }

  function navigateTo(section) {
    if (!sectionAllowed(section, { legacy: maySeeLegacy, importMusic: mayImportMusic })) return
    const nextHash = sectionHashes[section]
    if (!nextHash) return
    autoSpotlightBlockedRef.current = true
    if (section === 'youtube') {
      setYoutubeVisited(true)
      if (activeSection === 'youtube') window.dispatchEvent(new CustomEvent('mysic:global-home'))
    }
    setActiveSection(section)
    resetDetailIds()
    pushHash(nextHash, sectionHashes[DEFAULT_SECTION])
  }

  function navigateToPlaylist(playlistId) {
    autoSpotlightBlockedRef.current = true
    setActiveSection('playlist')
    setActiveAlbumId(null)
    setActiveArtistId(null)
    setActivePlaylistId(playlistId)
    pushHash(`#playlist-${playlistId}`, sectionHashes.playlists)
  }

  function navigateToAlbum(albumId) {
    autoSpotlightBlockedRef.current = true
    setActiveSection('album')
    setActiveAlbumId(albumId)
    setActiveArtistId(null)
    setActivePlaylistId(null)
    pushHash(`#${albumId}`, sectionHashes.albums)
  }

  function navigateToArtist(artistId) {
    if (!artistId) return
    autoSpotlightBlockedRef.current = true
    setActiveSection('artist')
    setActiveArtistId(artistId)
    setActiveAlbumId(null)
    setActivePlaylistId(null)
    pushHash(`#artist-${artistId}`, sectionHashes.artists)
  }

  function navigateBack(fallbackSection) {
    autoSpotlightBlockedRef.current = true
    if (window.history.state?.previousAppHash) window.history.back()
    else navigateTo(fallbackSection)
  }

  return { navigateBack, navigateTo, navigateToAlbum, navigateToArtist, navigateToPlaylist }
}

const RECENT_SHELF_TITLES = [
  'After Hours 3',
  'Tidal Memory 3',
  'Golden Hour 3',
  'Red Horizon 3',
  'Quiet Signal 3',
  'Low Tide 3',
]
const NEW_RELEASE_SHELF_TITLES = [
  'Open Roads 3',
  'Paper Moons 3',
  'Slow Signal 3',
  'Northern Lines 3',
  'Soft Focus 3',
  'Ember Glass 3',
]

/** Canciones destacadas por título, completadas hasta 6 extra con las primeras que haya. */
function getShelfSongs(songs, titles) {
  const selectedSongs = titles.reduce((selected, title) => {
    const song = songs.find((item) => item.title === title)
    if (song) selected.push(song)
    return selected
  }, [])
  const selectedIds = new Set(selectedSongs.map((song) => song.id))
  const additionalSongs = songs.filter((song) => !selectedIds.has(song.id)).slice(0, 6)
  return [...selectedSongs, ...additionalSongs]
}

function resolveSelectedSong(selectedSongContext, selectedSongId, songs) {
  if (selectedSongContext?.id === selectedSongId) return selectedSongContext
  return songs.find((song) => song.id === selectedSongId) ?? null
}

function resolveActiveArtist(activeArtistItem, activeArtistProfile, activeArtistId) {
  if (!activeArtistItem || activeArtistProfile?.id !== activeArtistId) return activeArtistItem
  return {
    ...activeArtistItem,
    artwork: activeArtistProfile.artwork,
    images: activeArtistProfile.images,
  }
}

function getMobileContextTitle(activeSection, activeArtist, activeAlbum, activePlaylist) {
  const contextTitles = {
    artist: activeArtist?.title,
    album: activeAlbum?.title,
    playlist: activePlaylist?.title,
  }
  return contextTitles[activeSection] ?? null
}

function useDiscoveryPage({
  catalogHasMore,
  catalogLoadingMore,
  createPlaylist,
  likedAlbumIds,
  likedArtistIds,
  likedSongIds,
  onImportNav,
  onCatalogRefresh,
  onCatalogLoadMore,
  onLogout,
  onDeletePlaylist,
  onReorderPlaylist,
  onSetTrackInPlaylist,
  onSongSelect,
  onToggleAlbumFavorite,
  onToggleArtistFavorite,
  onToggleFavorite,
  onUpdatePlaylist,
  playlists,
  searchQuery,
  searchSongs,
  selectedSongId,
  selectedSongRestored,
  songs,
  user,
}) {
  const mayImportMusic = canImportMusic(user)
  // Las secciones del Mysic antiguo solo las ve su dueño (ver legacyAccess.js); a los demás se les lleva al Inicio.
  const maySeeLegacy = canSeeLegacyMysic(user)
  const [activeSection, setActiveSection] = useState(() => {
    restoreLastRoute()
    const requestedSection = getSectionFromHash()
    return sectionAllowed(requestedSection, { legacy: maySeeLegacy, importMusic: mayImportMusic }) ? requestedSection : DEFAULT_SECTION
  })
  // YouTube Music se monta la primera vez que se visita y ya no se desmonta (la música sigue al cambiar de sección)
  const [youtubeVisited, setYoutubeVisited] = useState(activeSection === 'youtube')
  const [youtubePlayerVisible, setYoutubePlayerVisible] = useState(false)
  const [youtubePlaybackState, setYoutubePlaybackState] = useState({ currentSong: null, isPlaying: false })
  const [youtubePlaybackToggleNonce, setYoutubePlaybackToggleNonce] = useState(0)
  const [youtubePlaybackRequest, setYoutubePlaybackRequest] = useState(null)
  const [youtubeSearchRequest, setYoutubeSearchRequest] = useState({ nonce: 0, query: '' })
  const [youtubeStopNonce, setYoutubeStopNonce] = useState(0)
  const [youtubeViewKind, setYoutubeViewKind] = useState('home')
  // Vista exacta de YouTube (home, search, playlist, artist…): el buscador fijo de arriba solo va en el Inicio y en sus
  // resultados de búsqueda (para poder afinarla); en playlists, artistas, álbumes y demás apartados no aparece.
  const [youtubePage, setYoutubePage] = useState('home')
  const [youtubeActive, setYoutubeActive] = useState(null)
  const [youtubeLibrary, setYoutubeLibrary] = useState(readLibrarySummary)
  const [activeAlbumId, setActiveAlbumId] = useState(getAlbumIdFromHash)
  const [activeArtistId, setActiveArtistId] = useState(getArtistIdFromHash)
  const [activeArtistProfile, setActiveArtistProfile] = useState(null)
  const [spotlightArtist, setSpotlightArtist] = useState(null)
  const [activePlaylistId, setActivePlaylistId] = useState(getPlaylistIdFromHash)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [mobileBrandHidden, setMobileBrandHidden] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [playerCollapsed, setPlayerCollapsed] = useState(false)
  const togglePlayerCollapsed = () => runDockTransition(() => setPlayerCollapsed((collapsed) => !collapsed))
  const [discoveryLoading, setDiscoveryLoading] = useState(false)
  const [discoveryMix, setDiscoveryMix] = useState([])
  const [selectedSongContext, setSelectedSongContext] = useState(null)
  const [selectedSongPlaying, setSelectedSongPlaying] = useState(false)
  const [playerAnimationNonce, setPlayerAnimationNonce] = useState(0)
  const [playerFadeInNonce, setPlayerFadeInNonce] = useState(0)
  const [playbackToggleNonce, setPlaybackToggleNonce] = useState(0)
  const [playerAnalyser, setPlayerAnalyser] = useState(null)
  const [playlistPickerSong, setPlaylistPickerSong] = useState(null)
  const [playbackOwner, setPlaybackOwner] = useState(selectedSongId ? 'local' : null)
  // En escritorio cada descarga del servidor también se guarda en el disco del usuario.
  const downloads = useLocalDownloads(useDownloads())
  const userStorageId = user?.id ?? user?.email ?? user?.username
  const youtubeFavoriteStoragePrefix = `mysic:user:${userStorageId}:youtube`
  // Antes que los hijos lean "En repetición": el historial de reproducciones es de cada usuario.
  setPlayHistoryOwner(userStorageId)
  const youtubeSongFavorites = useYoutubeFavorites(
    `${youtubeFavoriteStoragePrefix}:favorite-songs`,
    'mysic:youtube:favorite-songs',
  )
  const autoSpotlightBlockedRef = useRef(false)
  const lastRecordedPlayRef = useRef(null)
  const playbackStateRef = useRef({ currentTime: 0, duration: 0, isPlaying: false, volume: 75 })
  const contentRef = useRef(null)
  // Barra de scroll superpuesta del área de contenido (no ocupa espacio; ver src/lib/overlayScrollbar.js).
  // Pegada al borde derecho del área, junto al reproductor.
  // La barra del bloque central va a la izquierda (junto a la barra lateral), no pegada al reproductor.
  useEffect(() => attachOverlayScrollbar(contentRef.current, { inset: 2, side: 'left' }), [])
  const discoveryLoadingTimerRef = useRef(null)
  const scrollPositionsRef = useRef(new Map())
  const mobileBrandHiddenRef = useRef(false)
  const activeRouteKey = `${activeSection}-${activePlaylistId ?? activeAlbumId ?? activeArtistId ?? ''}`
  const normalizedQuery = searchQuery.trim().toLocaleLowerCase()
  const filteredSongs = normalizedQuery ? searchSongs : songs
  // Este componente se repinta con cada cambio de reproducción, búsqueda o favorito; lo que sigue
  // recorre listas de hasta 250 canciones, así que se recalcula solo cuando cambian sus entradas.
  const youtubeFavoriteIds = youtubeSongFavorites.ids
  const youtubeFavoriteItems = youtubeSongFavorites.items
  const downloadItems = downloads.downloads.items
  const combinedLikedSongIds = useMemo(
    () => new Set([...likedSongIds, ...youtubeFavoriteIds]),
    [likedSongIds, youtubeFavoriteIds],
  )
  const externalFavoriteSongs = useMemo(
    () => youtubeFavoriteItems.map((song) => adaptSong(song)),
    [youtubeFavoriteItems],
  )
  const downloadedSongs = useMemo(
    () => downloadItems.map((song) => adaptSong(song)),
    [downloadItems],
  )

  useEffect(() => {
    if (!mobileMenuOpen) return undefined

    function closeMobileMenu(event) {
      if (event.key === 'Escape') setMobileMenuOpen(false)
    }

    document.addEventListener('keydown', closeMobileMenu)
    return () => document.removeEventListener('keydown', closeMobileMenu)
  }, [mobileMenuOpen])

  // Si empieza a sonar YouTube Music, se pausa el reproductor de Mysic
  useEffect(() => {
    if (!selectedSongPlaying) return undefined
    const pauseMysicPlayer = () => setPlaybackToggleNonce((nonce) => nonce + 1)
    window.addEventListener('yotubei:play', pauseMysicPlayer)
    return () => window.removeEventListener('yotubei:play', pauseMysicPlayer)
  }, [selectedSongPlaying])

  const recentSongs = useMemo(() => getShelfSongs(filteredSongs, RECENT_SHELF_TITLES), [filteredSongs])
  const newReleaseSongs = useMemo(
    () => getShelfSongs(filteredSongs, NEW_RELEASE_SHELF_TITLES)
      .map((song) => ({ ...song, badge: 'NUEVO', detail: 'EP \u00b7 2024' })),
    [filteredSongs],
  )
  const albumItems = useMemo(() => createAlbumItems(filteredSongs), [filteredSongs])
  const allAlbumItems = useMemo(() => createAlbumItems(songs), [songs])
  const artistItems = useMemo(() => createArtistItems(filteredSongs), [filteredSongs])
  const allArtistItems = useMemo(() => createArtistItems(songs), [songs])
  const resolvedPlaylists = useMemo(() => {
    const availableSongIds = new Set(songs.map((song) => song.id))
    return playlists.map((playlist) => ({
      ...playlist,
      externalSongs: playlist.externalSongs ?? [],
      songIds: playlist.songIds.filter((songId) => availableSongIds.has(songId)),
      tracks: getPlaylistTracks(playlist),
    }))
  }, [playlists, songs])
  const playlistsWithArtwork = useMemo(() => resolvedPlaylists.map((playlist) => {
    if (playlist.artwork) return playlist
    const firstSong = resolvePlaylistSongs(playlist, songs)[0]
    return firstSong?.artwork ? { ...playlist, artwork: firstSong.artwork } : playlist
  }), [resolvedPlaylists, songs])
  const orderedPlaylists = useMemo(
    () => playlistsWithArtwork
      .toSorted((first, second) => Number(second.pinned) - Number(first.pinned))
      .map((playlist) => ({ ...playlist, meta: `${getPlaylistTrackCount(playlist)} canciones` })),
    [playlistsWithArtwork],
  )
  const activePlaylist = playlistsWithArtwork.find((playlist) => playlist.id === activePlaylistId) ?? null
  const activePlaylistSongs = useMemo(
    () => (activePlaylist ? resolvePlaylistSongs(activePlaylist, songs) : []),
    [activePlaylist, songs],
  )
  const restoredPlaylistSongs = selectedSongRestored && activeSection === 'playlist'
    ? activePlaylistSongs
    : []
  const selectedSong = resolveSelectedSong(selectedSongContext, selectedSongId, songs)
  const playbackSongs = resolvePlaybackSongs(songs, discoveryMix, restoredPlaylistSongs, selectedSongId)
  const playbackQueue = getPlaybackQueue(playbackSongs, selectedSongId)
  const youtubeMounted = youtubeVisited || playbackSongs.some((song) => song.source === 'youtube')
  const activeAlbum = allAlbumItems.find((album) => album.id === activeAlbumId) ?? null
  const activeArtistItem = allArtistItems.find((artist) => artist.artistId === activeArtistId) ?? null
  const activeArtist = resolveActiveArtist(activeArtistItem, activeArtistProfile, activeArtistId)
  const mobileContextTitle = getMobileContextTitle(activeSection, activeArtist, activeAlbum, activePlaylist)

  useEffect(() => {
    function syncSectionFromHash() {
      const requestedSection = getSectionFromHash()
      const allowed = sectionAllowed(requestedSection, { legacy: maySeeLegacy, importMusic: mayImportMusic })
      const nextSection = allowed ? requestedSection : DEFAULT_SECTION
      if (!allowed) {
        window.history.replaceState(window.history.state, '', sectionHashes[DEFAULT_SECTION])
      }
      if (nextSection !== 'home') autoSpotlightBlockedRef.current = true
      if (nextSection === 'youtube') setYoutubeVisited(true)
      setActiveSection(nextSection)
      setActiveAlbumId(getAlbumIdFromHash)
      setActiveArtistId(getArtistIdFromHash)
      setActivePlaylistId(getPlaylistIdFromHash)
      rememberRouteHash()
    }

    window.addEventListener('hashchange', syncSectionFromHash)
    window.addEventListener('popstate', syncSectionFromHash)
    syncSectionFromHash()

    return () => {
      window.removeEventListener('hashchange', syncSectionFromHash)
      window.removeEventListener('popstate', syncSectionFromHash)
    }
  }, [mayImportMusic, maySeeLegacy])

  useLayoutEffect(() => {
    const content = contentRef.current
    if (!content) return undefined

    const scrollTargets = [
      content,
      content.querySelector('.artist-profile__content'),
      content.querySelector('.collection-detail__tracks'),
    ].filter(Boolean)
    const scrollPositions = scrollPositionsRef.current
    const savedPositions = scrollPositions.get(activeRouteKey)

    scrollTargets.forEach((target, index) => {
      target.scrollTo({
        top: savedPositions?.[index] ?? 0,
        behavior: 'instant',
      })
    })

    const mobileViewport = window.matchMedia('(max-width: 760px)')
    const titleSelector = activeSection === 'artist'
      ? '#artist-profile-title'
      : ['album', 'playlist'].includes(activeSection)
        ? '#collection-detail-title'
        : null

    function syncMobileBrand() {
      const title = titleSelector ? content.querySelector(titleSelector) : null
      const header = document.querySelector('.app-header')
      const nextHidden = Boolean(
        mobileViewport.matches
        && title
        && header
        && title.getBoundingClientRect().bottom <= header.getBoundingClientRect().bottom,
      )

      if (nextHidden === mobileBrandHiddenRef.current) return
      mobileBrandHiddenRef.current = nextHidden
      setMobileBrandHidden(nextHidden)
    }

    function rememberScrollPosition() {
      scrollPositions.set(
        activeRouteKey,
        scrollTargets.map((target) => target.scrollTop),
      )
      syncMobileBrand()
    }

    syncMobileBrand()
    scrollTargets.forEach((target) => target.addEventListener('scroll', rememberScrollPosition, { passive: true }))
    mobileViewport.addEventListener('change', syncMobileBrand)

    return () => {
      scrollTargets.forEach((target) => target.removeEventListener('scroll', rememberScrollPosition))
      mobileViewport.removeEventListener('change', syncMobileBrand)
    }
  }, [activeAlbum?.title, activeArtist?.title, activePlaylist?.title, activeRouteKey, activeSection])

  useEffect(() => () => clearTimeout(discoveryLoadingTimerRef.current), [])

  useEffect(() => {
    let cancelled = false

    setActiveArtistProfile(null)
    if (!activeArtistId) return undefined

    catalogApi.getArtist(activeArtistId)
      .then((profile) => {
        if (!cancelled) setActiveArtistProfile(profile)
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [activeArtistId])

  useEffect(() => {
    let cancelled = false

    if (activeSection !== 'home' || !user || autoSpotlightBlockedRef.current) return undefined

    catalogApi.getArtistSpotlight()
      .then((artist) => {
        if (!cancelled && !autoSpotlightBlockedRef.current) setSpotlightArtist(artist)
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [activeSection, user])

  const { preview, startPreview, stopPreview } = useSongPreview(selectedSongPlaying)
  const { selectSong, startWeeklyDiscovery } = useSongSelection({
    autoSpotlightBlockedRef,
    discoveryLoadingTimerRef,
    onSongSelect,
    setDiscoveryLoading,
    setDiscoveryMix,
    setPlayerAnimationNonce,
    setPlayerFadeInNonce,
    setSelectedSongContext,
    setSelectedSongPlaying,
    setPlaybackOwner,
    songs,
    stopPreview,
  })
  const publishMiniPlayerSnapshot = useCallback((playbackState) => {
    playbackStateRef.current = playbackState
    publishPlaybackState({
      ...playbackState,
      queue: getFollowingSongs(playbackSongs, selectedSongId),
      track: selectedSong,
      updatedAt: Date.now(),
    }).catch(() => {})
  }, [playbackSongs, selectedSong, selectedSongId])

  useEffect(() => {
    if (selectedSong) {
      const playbackState = playbackStateRef.current
      publishPlaybackState({
        ...playbackState,
        currentTime: 0,
        duration: selectedSong.durationSeconds ?? playbackState.duration,
        isPlaying: false,
        queue: getFollowingSongs(playbackSongs, selectedSong.id),
        track: selectedSong,
        updatedAt: Date.now(),
      }).catch(() => {})
      return
    }

    publishPlaybackState({
      currentTime: 0,
      duration: 0,
      isPlaying: false,
      queue: [],
      track: null,
      updatedAt: Date.now(),
      volume: 0,
    }).catch(() => {})
  }, [playbackSongs, selectedSong])

  const { navigateBack, navigateTo, navigateToAlbum, navigateToArtist, navigateToPlaylist } = useDiscoveryNavigation({
    activeSection,
    autoSpotlightBlockedRef,
    mayImportMusic,
    maySeeLegacy,
    setActiveAlbumId,
    setActiveArtistId,
    setActivePlaylistId,
    setActiveSection,
    setYoutubeVisited,
  })

  useEffect(() => {
    const onView = (event) => {
      const { id, kind } = event.detail ?? {}
      setYoutubeViewKind((previous) => sidebarViewFor(kind, previous))
      setYoutubePage(kind ?? 'home')
      // Una playlist de la cuenta o los Me gusta abiertos: la barra lateral resalta esa entrada.
      setYoutubeActive(kind === 'liked' ? { type: 'liked' } : (kind === 'playlist' || kind === 'mysic-playlist') && id ? { id, type: kind } : null)
    }
    window.addEventListener('mysic:youtube-view', onView)
    return () => window.removeEventListener('mysic:youtube-view', onView)
  }, [])

  // Playlists y Me gusta de la cuenta de YouTube Music para la barra lateral (los publica YoutubeView).
  useEffect(() => {
    const onLibrary = (event) => setYoutubeLibrary(event.detail ?? EMPTY_LIBRARY_SUMMARY)
    window.addEventListener(LIBRARY_SUMMARY_EVENT, onLibrary)
    return () => window.removeEventListener(LIBRARY_SUMMARY_EVENT, onLibrary)
  }, [])

  // Inicio / Explorar / Biblioteca de la barra lateral: abren la sección de YouTube Music en esa vista.
  function openYoutubeView(view) {
    setMobileMenuOpen(false)
    const alreadyThere = activeSection === 'youtube'
    if (!alreadyThere) navigateTo('youtube')
    window.__mysicYoutubeNav = view
    window.dispatchEvent(new CustomEvent('mysic:youtube-nav', { detail: { view } }))
  }

  // Las playlists de Mysic hechas solo de canciones de YouTube (las importadas de Spotify, las creadas desde YouTube)
  // se abren con la misma página que las de YouTube Music. Vacías o con canciones del catálogo propio, en la vista
  // clásica (que permite añadir y reordenar).
  function openMysicPlaylist(playlistId) {
    setMobileMenuOpen(false)
    const playlist = orderedPlaylists.find((item) => item.id === playlistId)
    const tracks = playlist ? getPlaylistTracks(playlist) : []
    if (!playlist || !tracks.length || !tracks.every((track) => track.source === 'youtube')) {
      navigateToPlaylist(playlistId)
      return
    }
    openYoutubeView({
      playlist: { description: playlist.description, id: playlist.id, songs: tracks, thumbnail: playlist.artwork || tracks[0]?.thumbnail, title: playlist.title },
      type: 'mysic-playlist',
    })
  }

  // "Abrir enlace" (barra de título): lleva a la sección de YouTube Music y allí se abre/reproduce lo pegado.
  const openLinkRef = useRef(null)
  useEffect(() => {
    openLinkRef.current = (target) => openYoutubeView({ type: 'link', target })
  })
  useEffect(() => {
    const onOpenLink = (event) => openLinkRef.current?.(event.detail)
    window.addEventListener('mysic:open-link', onOpenLink)
    return () => window.removeEventListener('mysic:open-link', onOpenLink)
  }, [])

  function changeGlobalSearch(query) {
    if (query.trim()) setYoutubeVisited(true)
    setYoutubeSearchRequest((current) => ({ ...current, query }))
  }

  function submitGlobalSearch(query) {
    const trimmed = query.trim()
    if (!trimmed) return
    navigateTo('youtube')
    setYoutubeSearchRequest((current) => ({ nonce: current.nonce + 1, query: trimmed }))
  }

  function dismissArtistSpotlight() {
    const artistId = spotlightArtist?.artistId
    setSpotlightArtist(null)
    if (artistId) catalogApi.markArtistSpotlightViewed(artistId).catch(() => {})
  }


  function playExternalSong(song, { contextSongs = null, preserveDiscoveryMix = false } = {}) {
    if (contextSongs) setDiscoveryMix(contextSongs)
    else if (!preserveDiscoveryMix) setDiscoveryMix([])
    setYoutubeVisited(true)
    setYoutubePlaybackRequest((current) => ({ nonce: (current?.nonce ?? 0) + 1, song }))
  }

  // Estadísticas: reproducir una lista de YouTube Music desde una posición (sin salir de la página).
  function playYoutubeSongs(songs, index = 0) {
    if (!songs?.length) return
    setDiscoveryMix([])
    setYoutubeVisited(true)
    setYoutubePlaybackRequest((current) => ({ nonce: (current?.nonce ?? 0) + 1, song: songs[index] ?? songs[0], songs, index }))
  }

  // Importar una playlist de Spotify (features/link): el almacén busca las canciones y pide aquí guardarlas, reproducirlas
  // y avisar. Se renueva en cada render para usar siempre las playlists y funciones al día. La playlist queda fijada
  // (la primera de la barra lateral) y NO se abre ninguna página: el progreso se ve en el cuadro y en el sidebar.
  const spotifyImportState = useSpotifyImport()
  useEffect(() => {
    spotifyImport.configure({
      notify: showToast,
      play: (songs) => playYoutubeSongs(songs, 0),
      save: async (details, knownId) => {
        const existing = knownId ? null : playlists.find((playlist) => playlist.title === details.title && playlist.description === details.description)
        const targetId = knownId ?? existing?.id
        if (targetId) {
          const updated = await onUpdatePlaylist(targetId, { artwork: details.artwork, pinned: true, tracks: details.tracks })
          return updated ? { id: targetId, updated: Boolean(existing) } : null
        }
        const createdId = await createPlaylist({ artwork: details.artwork, description: details.description, pinned: true, title: details.title, tracks: details.tracks })
        return createdId ? { id: createdId, updated: false } : null
      },
    })
  })

  function playContextSong(song, contextSongs = playbackSongs) {
    if (!song) return false
    if (song.source === 'youtube') {
      playExternalSong(song, { contextSongs })
      return true
    }

    selectSong(song.id, {
      animatePlayer: false,
      contextSong: song,
      contextSongs,
    })
    return true
  }

  function advancePlaybackFrom(currentSong, offset) {
    const nextSong = getRelativePlaybackSong(playbackSongs, currentSong, offset)
    return playContextSong(nextSong, playbackSongs)
  }

  useMiniPlayerCommandListener({
    onNext: () => advancePlaybackFrom(selectedSong, 1),
    onPrevious: () => advancePlaybackFrom(selectedSong, -1),
    onSelect: (songId) => playContextSong(
      playbackSongs.find((song) => song.id === songId) ?? null,
      playbackSongs,
    ),
  })

  // Me gusta de una canción de YouTube: se aplica al instante y se reenvía a la cuenta vinculada; si YouTube Music lo
  // rechaza, se deshace y se avisa (ver youtube/ratingSync.js).
  function toggleYoutubeSong(songId, liked, song) {
    youtubeSongFavorites.toggleFavorite(songId, liked, song)
    void ratingSync.push('song', songId, liked).then((result) => {
      if (result !== 'failed') return
      youtubeSongFavorites.toggleFavorite(songId, !liked, song)
      showToast('YouTube Music no pudo guardar el Me gusta. Se deshizo el cambio.')
    })
  }

  function toggleSongFavorite(songId, liked, song) {
    if (song?.source === 'youtube') {
      toggleYoutubeSong(songId, liked, song)
      return
    }
    onToggleFavorite?.(songId, liked)
  }

  function renderDownloadAction(song) {
    if (song.source !== 'youtube') return null
    const job = downloads.downloads.jobs[song.id]
    const downloaded = downloads.downloadedIds.has(song.id)
    const busy = job?.status === 'downloading'
    const Icon = busy ? LoaderCircle : downloaded ? Trash2 : Download
    const label = downloaded ? `Eliminar descarga de ${song.title}` : `Descargar ${song.title}`
    return (
      <button
        className="collection-detail__track-action"
        type="button"
        aria-label={label}
        title={label}
        disabled={busy || (!downloads.online && !downloaded)}
        onClick={() => downloaded ? downloads.deleteDownload(song.id) : downloads.downloadSong(song)}
      >
        <Icon className={busy ? 'yt-spin' : undefined} size={16} strokeWidth={1.8} aria-hidden="true" />
      </button>
    )
  }

  function updateYoutubePlaybackState(nextState) {
    // Historial local para "En repetición": una anotación por canción que empieza a sonar.
    const playingSong = nextState.isPlaying ? nextState.currentSong : null
    if (playingSong && playingSong.id !== lastRecordedPlayRef.current) {
      lastRecordedPlayRef.current = playingSong.id
      recordPlayInStorage(playingSong)
      // Últimas escuchas ("Volver a escuchar"): la canción suelta o el álbum/playlist del que forma parte.
      noteSongPlay(playingSong)
    } else if (!nextState.currentSong) {
      lastRecordedPlayRef.current = null
    }
    setYoutubePlaybackState(nextState)
    setYoutubePlayerVisible(Boolean(nextState.currentSong))
    setPlaybackOwner((owner) => {
      if (!nextState.currentSong) return owner === 'youtube' ? null : owner
      return owner ?? 'youtube'
    })
  }

  const nextLocalSongAfterGlobal = playbackOwner === 'youtube' && youtubePlaybackState.currentSong
    ? getRelativePlaybackSong(
      playbackSongs,
      { ...youtubePlaybackState.currentSong, source: 'youtube' },
      1,
    )
    : null
  const nextLocalAudioUrl = nextLocalSongAfterGlobal?.source === 'youtube'
    ? null
    : nextLocalSongAfterGlobal?.audioUrl

  useEffect(() => {
    if (!nextLocalAudioUrl) return undefined

    const audio = new Audio()
    audio.crossOrigin = 'anonymous'
    audio.preload = 'auto'
    audio.src = nextLocalAudioUrl
    audio.load()
    return () => {
      audio.removeAttribute('src')
      audio.load()
    }
  }, [nextLocalAudioUrl])

  const {
    deletePlaylist, openCreatePlaylist, openEditPlaylist, playlistEditor, savePlaylist,
    setPlaylistEditor, togglePlaylistPinned,
  } = usePlaylistActions({
    activePlaylist,
    createPlaylist,
    navigateTo,
    navigateToPlaylist,
    onDeletePlaylist,
    onSetTrackInPlaylist,
    onUpdatePlaylist,
    setActivePlaylistId,
    setPlaylistPickerSong,
  })

  const localPlayerVisible = playbackOwner === 'local' && selectedSong && !spotlightArtist
  const globalPlayerVisible = playbackOwner === 'youtube' && youtubePlayerVisible
  const playerVisible = Boolean(localPlayerVisible || globalPlayerVisible)

  function renderPage() {
    return (
    <div className={`music-app${activeSection === 'youtube' && (youtubePage === 'home' || youtubePage === 'search') ? ' music-app--search-bar' : ''}${sidebarCollapsed ? ' music-app--sidebar-collapsed' : ''}${playerVisible ? ' music-app--player-open' : ''}${playerVisible && playerCollapsed ? ' music-app--player-collapsed' : ''}`} id="music-home">
      <AppHeader
        collapsed={sidebarCollapsed}
        mobileBrandHidden={mobileBrandHidden}
        mobileContextTitle={mobileContextTitle}
        mobileMenuOpen={mobileMenuOpen}
        onHome={() => navigateTo(DEFAULT_SECTION)}
        onLogout={onLogout}
        onMobileMenuClose={() => setMobileMenuOpen(false)}
        onMobileMenuToggle={() => setMobileMenuOpen((open) => !open)}
        onSearchChange={changeGlobalSearch}
        onSearchSubmit={submitGlobalSearch}
        onSidebarToggle={() => setSidebarCollapsed((collapsed) => !collapsed)}
        searchQuery={youtubeSearchRequest.query}
        user={user}
      />
      <AppSidebar
        activePlaylistId={activePlaylistId}
        activeSection={activeSection}
        canImportMusic={mayImportMusic}
        showLegacy={maySeeLegacy}
        importPill={importPill(spotifyImportState)}
        onOpenImport={() => spotifyImport.reopen()}
        collapsed={sidebarCollapsed}
        mobileOpen={mobileMenuOpen}
        onCreatePlaylist={() => {
          setMobileMenuOpen(false)
          openCreatePlaylist()
        }}
        onEditPlaylist={openEditPlaylist}
        onImportNav={() => {
          setMobileMenuOpen(false)
          autoSpotlightBlockedRef.current = true
          onImportNav?.()
        }}
        onMobileClose={() => setMobileMenuOpen(false)}
        onNavigate={(section) => {
          setMobileMenuOpen(false)
          navigateTo(section)
        }}
        onYoutubeNavigate={openYoutubeView}
        youtubeActive={youtubeActive}
        youtubeLibrary={youtubeLibrary}
        youtubeView={youtubeViewKind}
        onOpenPlaylist={openMysicPlaylist}
        onTogglePlaylistPinned={togglePlaylistPinned}
        playlists={orderedPlaylists}
      />
      <PinsShelf key={userStorageId} owner={user?.username} onOpen={openYoutubeView} onPlaySongs={playYoutubeSongs} storageKey={`mysic:user:${userStorageId}:pins`} />

      <ContentTopbar contentRef={contentRef} />
      <div className="music-app__content" ref={contentRef}>
        {activeSection === 'import' && mayImportMusic ? (
          <Suspense fallback={<div className="collection-empty" role="status">Cargando importador…</div>}>
            <MusicImportView onCatalogRefresh={onCatalogRefresh} />
          </Suspense>
        ) : activeSection === 'youtube' ? null : (
        <main className="music-app__main">
          <div className="music-workspace" key={activeRouteKey}>
            {activeSection === 'home' && (
              <div className="home-page">
                <HomeDiscoveryPrompt
                  disabled={!songs.length}
                  loading={discoveryLoading}
                  onDiscover={startWeeklyDiscovery}
                />

                {!songs.length && catalogLoadingMore && <HomeSkeleton />}

                {orderedPlaylists.length > 0 && (
                  <HomeRail items={orderedPlaylists} onSelect={navigateToPlaylist} selectedId={activePlaylistId} title="Tus playlists" />
                )}

                <SongList
                  hasMore={catalogHasMore}
                  key={normalizedQuery}
                  likedSongIds={combinedLikedSongIds}
                  loadingMore={catalogLoadingMore}
                  onAddToPlaylist={setPlaylistPickerSong}
                  onAlbumSelect={(albumId) => navigateToAlbum(`album-${albumId}`)}
                  onArtistSelect={navigateToArtist}
                  onLoadMore={onCatalogLoadMore}
                  onPlaybackToggle={() => setPlaybackToggleNonce((nonce) => nonce + 1)}
                  onPreviewStart={startPreview}
                  onPreviewStop={stopPreview}
                  onSongSelect={selectSong}
                  onToggleFavorite={toggleSongFavorite}
                  preview={preview}
                  selectedSongId={selectedSongId}
                  selectedSongPlaying={selectedSongPlaying}
                  songs={filteredSongs}
                />

                <HomeRail
                  items={recentSongs}
                  onPlaybackToggle={() => setPlaybackToggleNonce((nonce) => nonce + 1)}
                  onPreviewStart={startPreview}
                  onPreviewStop={stopPreview}
                  onSelect={selectSong}
                  preview={preview}
                  selectedId={selectedSongId}
                  selectedItemPlaying={selectedSongPlaying}
                  title="Escuchado recientemente"
                />

                <HomeRail
                  items={newReleaseSongs}
                  onPlaybackToggle={() => setPlaybackToggleNonce((nonce) => nonce + 1)}
                  onPreviewStart={startPreview}
                  onPreviewStop={stopPreview}
                  onSelect={selectSong}
                  preview={preview}
                  selectedId={selectedSongId}
                  selectedItemPlaying={selectedSongPlaying}
                  title="Nuevos lanzamientos"
                />
              </div>
            )}

            {activeSection !== 'home' && activeSection !== 'downloads' && activeSection !== 'radio' && activeSection !== 'playlists' && activeSection !== 'playlist' && activeSection !== 'album' && activeSection !== 'artist' && activeSection !== 'youtube' && (
              <SectionRoute
                albumItems={albumItems}
                artistItems={artistItems}
                likedAlbumIds={likedAlbumIds}
                likedArtistIds={likedArtistIds}
                likedSongIds={combinedLikedSongIds}
                externalFavoriteSongs={externalFavoriteSongs}
                newReleaseSongs={newReleaseSongs}
                onAddToPlaylist={setPlaylistPickerSong}
                onAlbumSelect={navigateToAlbum}
                onArtistSelect={navigateToArtist}
                onPlaybackToggle={() => setPlaybackToggleNonce((nonce) => nonce + 1)}
                onExternalSongSelect={playExternalSong}
                onPreviewStart={startPreview}
                onPreviewStop={stopPreview}
                onSongSelect={selectSong}
                onToggleArtistFavorite={onToggleArtistFavorite}
                onToggleFavorite={toggleSongFavorite}
                preview={preview}
                recentSongs={recentSongs}
                onPlayYoutubeSongs={playYoutubeSongs}
                onYoutubeNavigate={openYoutubeView}
                searchKey={normalizedQuery}
                section={activeSection}
                selectedSongId={selectedSongId}
                selectedSongPlaying={selectedSongPlaying}
                songs={filteredSongs}
              />
            )}

            {activeSection === 'album' && activeAlbum && (
              <AlbumView
                album={activeAlbum}
                likedAlbumIds={likedAlbumIds}
                likedSongIds={combinedLikedSongIds}
                onAddToPlaylist={setPlaylistPickerSong}
                onBack={() => navigateBack('albums')}
                onArtistSelect={navigateToArtist}
                onPlaybackToggle={() => setPlaybackToggleNonce((nonce) => nonce + 1)}
                onSongSelect={selectSong}
                onToggleAlbumFavorite={onToggleAlbumFavorite}
                onToggleFavorite={toggleSongFavorite}
                selectedSongId={selectedSongId}
                selectedSongAlbumId={selectedSong?.albumId}
                selectedSongPlaying={selectedSongPlaying}
                songs={songs}
              />
            )}

            {activeSection === 'album' && !activeAlbum && (
              <div className="collection-empty" role="status">No encontramos este álbum.</div>
            )}

            {activeSection === 'artist' && activeArtist && (
              <ArtistView
                artist={activeArtist}
                likedArtistIds={likedArtistIds}
                likedSongIds={combinedLikedSongIds}
                onAddToPlaylist={setPlaylistPickerSong}
                onAlbumSelect={(albumId) => navigateToAlbum(`album-${albumId}`)}
                onBack={() => navigateBack('artists')}
                onPlaybackToggle={() => setPlaybackToggleNonce((nonce) => nonce + 1)}
                onSongSelect={selectSong}
                onToggleArtistFavorite={onToggleArtistFavorite}
                onToggleFavorite={toggleSongFavorite}
                selectedSongId={selectedSongId}
                selectedSongPlaying={selectedSongPlaying}
                songs={songs}
              />
            )}

            {activeSection === 'artist' && !activeArtist && (
              <div className="collection-empty" role="status">No encontramos este artista.</div>
            )}

            {activeSection === 'playlists' && (
              <div className="route-page playlist-library-page">
                <div className="collection-heading">
                  <h1>Playlists</h1>
                  <button className="song-pagination__step" type="button" onClick={() => openCreatePlaylist()}>
                    Crear playlist
                  </button>
                </div>
                <HomeRail items={orderedPlaylists} onSelect={navigateToPlaylist} selectedId={activePlaylistId} title="Tus playlists" />
              </div>
            )}

            {activeSection === 'playlist' && activePlaylist && (
              <PlaylistView
                likedSongIds={combinedLikedSongIds}
                onAddToPlaylist={setPlaylistPickerSong}
                onAlbumSelect={(albumId) => navigateToAlbum(`album-${albumId}`)}
                onArtistSelect={navigateToArtist}
                onBack={() => navigateBack('playlists')}
                onDelete={deletePlaylist}
                onEdit={openEditPlaylist}
                onExternalSongSelect={playExternalSong}
                onExternalPlaybackToggle={() => setYoutubePlaybackToggleNonce((nonce) => nonce + 1)}
                onDownloadCollection={activePlaylistSongs.some((song) => song.source === 'youtube')
                  ? () => downloads.downloadMany(activePlaylistSongs.filter((song) => song.source === 'youtube'))
                  : null}
                onPlaybackToggle={() => setPlaybackToggleNonce((nonce) => nonce + 1)}
                onReorderPlaylist={onReorderPlaylist}
                onSetTrackInPlaylist={onSetTrackInPlaylist}
                onSongSelect={selectSong}
                onToggleFavorite={toggleSongFavorite}
                onTogglePinned={togglePlaylistPinned}
                playlist={activePlaylist}
                selectedSongId={playbackOwner === 'youtube' ? youtubePlaybackState.currentSong?.id : selectedSongId}
                selectedSongPlaying={playbackOwner === 'youtube' ? youtubePlaybackState.isPlaying : selectedSongPlaying}
                selectedSongSource={playbackOwner === 'youtube' ? 'youtube' : 'local'}
                renderTrackActions={renderDownloadAction}
                songs={songs}
              />
            )}

            {activeSection === 'playlist' && !activePlaylist && (
              <div className="collection-empty" role="status">No encontramos esta playlist.</div>
            )}

            {activeSection === 'downloads' && (
              <div className="route-page">
                <SongList
                  emptyMessage="Aún no tienes música descargada. Descarga canciones desde YouTube Music."
                  likedSongIds={combinedLikedSongIds}
                  onAddToPlaylist={setPlaylistPickerSong}
                  onExternalSongSelect={playExternalSong}
                  onPlaybackToggle={() => setYoutubePlaybackToggleNonce((nonce) => nonce + 1)}
                  onToggleFavorite={toggleSongFavorite}
                  renderSongActions={renderDownloadAction}
                  selectedSongId={playbackOwner === 'youtube' ? youtubePlaybackState.currentSong?.id : null}
                  selectedSongPlaying={playbackOwner === 'youtube' && youtubePlaybackState.isPlaying}
                  songs={downloadedSongs}
                  title="Descargas"
                />
              </div>
            )}

            {activeSection === 'radio' && (
              <section className="library-view" aria-labelledby="radio-title">
                <div className="collection-heading">
                  <h1 id="radio-title">Radio</h1>
                  <span>00</span>
                </div>
                <div className="collection-empty">Las estaciones apareceran aqui.</div>
              </section>
            )}
          </div>
        </main>
      )}
        {youtubeMounted && (
          <div className="youtube-section" hidden={activeSection !== 'youtube'}>
            <Suspense fallback={<div className="collection-empty" role="status">Cargando YouTube Music…</div>}>
              <YoutubeView
                active={activeSection === 'youtube'}
                downloads={downloads}
                favoriteStoragePrefix={youtubeFavoriteStoragePrefix}
                likedSongIds={youtubeSongFavorites.ids}
                onAddToPlaylist={setPlaylistPickerSong}
                onPlaybackOwnerClaim={({ preserveContext = false } = {}) => {
                  if (!preserveContext) setDiscoveryMix([])
                  setYoutubePlayerVisible(true)
                  setPlaybackOwner('youtube')
                }}
                onPlaybackStateChange={updateYoutubePlaybackState}
                onPlayerCollapseToggle={togglePlayerCollapsed}
                onQueueEnd={() => advancePlaybackFrom(
                  youtubePlaybackState.currentSong
                    ? { ...youtubePlaybackState.currentSong, source: 'youtube' }
                    : null,
                  1,
                )}
                onQueueStart={() => advancePlaybackFrom(
                  youtubePlaybackState.currentSong
                    ? { ...youtubePlaybackState.currentSong, source: 'youtube' }
                    : null,
                  -1,
                )}
                onSearchNavigate={() => navigateTo('youtube')}
                onAddSongFavorites={youtubeSongFavorites.addFavorites}
                onRemoveSongFavorites={youtubeSongFavorites.removeFavorites}
                mysicPlaylists={orderedPlaylists}
                profile={user}
                onOpenMysicPlaylist={openMysicPlaylist}
                onSetTrackInPlaylist={onSetTrackInPlaylist}
                onToggleSongFavorite={toggleYoutubeSong}
                playbackToggleNonce={youtubePlaybackToggleNonce}
                playerCollapsed={playerCollapsed}
                playbackRequest={youtubePlaybackRequest}
                searchRequest={youtubeSearchRequest}
                stopNonce={youtubeStopNonce}
                suppressed={playbackOwner !== 'youtube'}
              />
            </Suspense>
          </div>
        )}
    </div>

      {spotlightArtist && (
        <Suspense fallback={null}>
          <NewArtistSpotlight
            artist={spotlightArtist}
            artistLiked={likedArtistIds?.has(spotlightArtist.artistId)}
            likedSongIds={combinedLikedSongIds}
            onAddToPlaylist={setPlaylistPickerSong}
            onAlbumSelect={(albumId) => navigateToAlbum(`album-${albumId}`)}
            onArtistSelect={navigateToArtist}
            onDismiss={dismissArtistSpotlight}
            onPlaybackToggle={() => setPlaybackToggleNonce((nonce) => nonce + 1)}
            onPreviewStart={startPreview}
            onPreviewStop={stopPreview}
            onSongSelect={selectSong}
            onToggleFavorite={toggleSongFavorite}
            onToggleArtistFavorite={onToggleArtistFavorite}
            preview={preview}
            selectedSongId={selectedSongId}
            selectedSongPlaying={selectedSongPlaying}
            songs={spotlightArtist.songs}
          />
        </Suspense>
      )}

      {selectedSong && (
        <Suspense fallback={null}>
          <PlayerDock
          animationNonce={playerAnimationNonce}
          autoPlay={!selectedSongRestored}
          collapsed={playerCollapsed}
          fadeInNonce={playerFadeInNonce}
          isLoading={discoveryLoading}
          onAnalyserChange={setPlayerAnalyser}
          onClose={() => selectSong(null)}
          onAlbumSelect={(albumId) => navigateToAlbum(`album-${albumId}`)}
          onArtistSelect={navigateToArtist}
          onNext={() => advancePlaybackFrom(selectedSong, 1)}
          onOpenMiniPlayer={() => {
            claimMiniPlayer('mysic')
            publishMiniPlayerSnapshot(playbackStateRef.current)
            openMiniPlayerWindow().catch(() => {})
          }}
          onPlaybackChange={(playing) => {
            setSelectedSongPlaying(playing)
            // Si empieza a sonar Mysic, se pausa YouTube Music
            if (playing) {
              claimMiniPlayer('mysic')
              setYoutubeStopNonce((nonce) => nonce + 1)
              window.dispatchEvent(new CustomEvent('yotubei:pause'))
            }
          }}
          onPlaybackStateChange={publishMiniPlayerSnapshot}
          onPrevious={() => advancePlaybackFrom(selectedSong, -1)}
          onQueueSelect={(song) => playContextSong(song, playbackSongs)}
          liked={combinedLikedSongIds.has(selectedSong.id)}
          onToggleFavorite={(liked) => toggleSongFavorite(selectedSong.id, liked, selectedSong)}
          onToggleCollapsed={togglePlayerCollapsed}
          playbackToggleNonce={playbackToggleNonce}
          queue={playbackQueue}
          suppressed={Boolean(spotlightArtist) || playbackOwner !== 'local'}
          track={selectedSong}
          />
        </Suspense>
      )}

      {playlistEditor && (
        <PlaylistEditorModal
          initialPlaylist={playlistEditor.initialPlaylist}
          mode={playlistEditor.mode}
          onClose={() => setPlaylistEditor(null)}
          onSave={savePlaylist}
          playlists={resolvedPlaylists}
          songs={songs}
        />
      )}

      <SpotifyImportModal />

      {playlistPickerSong && (
        <PlaylistPickerModal
          analyser={playerAnalyser}
          libraryPlaylists={youtubeLibrary.playlists}
          onAdd={async (selectedPlaylistIds) => {
            // Playlists de Mysic; las de YouTube Music las guarda el propio diálogo. Cierra él si todo fue bien.
            const selectedIds = new Set(selectedPlaylistIds)
            const results = await Promise.all(playlists.map((playlist) => (
              onSetTrackInPlaylist(playlist.id, playlistPickerSong, selectedIds.has(playlist.id))
            )))
            return results.every(Boolean)
          }}
          onClose={() => setPlaylistPickerSong(null)}
          onCreate={() => openCreatePlaylist(playlistPickerSong)}
          playing={playbackOwner === 'youtube'
            ? youtubePlaybackState.isPlaying && youtubePlaybackState.currentSong?.id === playlistPickerSong.id
            : selectedSongPlaying && selectedSongId === playlistPickerSong.id}
          playlists={resolvedPlaylists}
          song={playlistPickerSong}
        />
      )}
    </div>
    )
  }

  return renderPage()
}

function DiscoveryView(props) {
  return useDiscoveryPage(props)
}

export default DiscoveryView
