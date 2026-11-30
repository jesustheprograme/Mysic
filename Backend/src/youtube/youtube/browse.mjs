import { getYoutube } from './client.mjs';
import { config } from '../config.mjs';
import { createAsyncTtlCache } from '../utils/asyncCache.mjs';
import { continuationToken, getExtendedLibrary, invalidateExtendedLibrary, parseLibraryPage } from './library.mjs';
import { mapAlbumItem, mapArtistItem, mapSong, pickThumbnail, plainText } from './mappers.mjs';

const albumCache = createAsyncTtlCache({ ttlMs: 6 * 60 * 60 * 1000, maxSize: config.requestCacheMax });
const ALBUM_LOOKUP_CONCURRENCY = 4;
const MAX_LIBRARY_PAGES = 20;

function mapQueueSong(item) {
  return mapSong({
    ...item,
    id: item.video_id ?? item.id,
    title: plainText(item.title),
  });
}

function findAlbum(item) {
  const metadata = [item.subtitle, ...(item.flex_columns || []).map((column) => column?.title)];
  for (const text of metadata) {
    const album = text?.runs?.find((run) => run.endpoint?.payload?.browseId?.startsWith('MPR'));
    if (album) return { id: album.endpoint.payload.browseId, name: plainText(album.text) };
  }
  return null;
}

export function mapBrowseItem(item) {
  if (!item) return null;

  if (item.type === 'PlaylistPanelVideo') return { kind: 'song', ...mapQueueSong(item) };
  if ((item.item_type === 'song' || item.item_type === 'video') && item.id) {
    const album = findAlbum(item);
    const artists = item.artists || (item.author ? [item.author] : undefined);
    return {
      kind: 'song',
      ...mapSong({ ...item, artists }, { album: album?.name, albumId: album?.id }),
    };
  }
  if (item.item_type === 'artist' && item.id) return { kind: 'artist', ...mapArtistItem(item) };
  if (item.item_type === 'album' && item.id) {
    const album = mapAlbumItem(item);
    return { ...album, kind: 'album', releaseKind: album.kind };
  }
  if (item.item_type === 'playlist' && item.id) {
    return {
      kind: 'playlist',
      id: item.id.replace(/^VL/, ''),
      title: plainText(item.title) || 'Playlist',
      subtitle: plainText(item.subtitle),
      thumbnail: pickThumbnail(item.thumbnail ?? item.thumbnails),
    };
  }
  return null;
}

export function mapShelf(shelf) {
  const items = (shelf?.contents || []).map(mapBrowseItem).filter(Boolean);
  if (!items.length) return null;
  return {
    title: plainText(shelf.header?.title) || 'Para ti',
    items,
  };
}

function mapShelves(sections) {
  return (sections || []).map(mapShelf).filter(Boolean);
}

async function loadAlbum(videoId, youtube) {
  try {
    return await albumCache.get(videoId, async () => {
      const info = await youtube.music.getInfo(videoId);
      const queue = await info.getUpNext?.(false);
      const currentSong = queue?.contents?.find((item) => (item.video_id ?? item.id) === videoId);
      return {
        id: currentSong?.album?.id || null,
        name: plainText(currentSong?.album?.name)
          || plainText(info.player_overlays?.browser_media_session?.album),
      };
    });
  } catch (error) {
    console.warn(`No se pudo identificar el lanzamiento de ${videoId}: ${error.message}`);
    return null;
  }
}

export async function enrichShelfAlbums(shelves, youtube) {
  const missing = shelves.flatMap((shelf) => shelf.items)
    .filter((item) => item.kind === 'song' && !item.albumId);

  for (let index = 0; index < missing.length; index += ALBUM_LOOKUP_CONCURRENCY) {
    const batch = missing.slice(index, index + ALBUM_LOOKUP_CONCURRENCY);
    await Promise.all(batch.map(async (item) => {
      const album = await loadAlbum(item.id, youtube);
      if (album?.name) item.album = album.name;
      if (album?.id) item.albumId = album.id;
    }));
  }
  return shelves;
}

export function mergeHomeShelves(initialShelves, continuationShelves) {
  const titles = new Set(initialShelves.map((shelf) => shelf.title));
  return [
    ...initialShelves,
    ...continuationShelves.filter((shelf) => !titles.has(shelf.title)),
  ];
}

export async function getHome(youtube = getYoutube()) {
  const home = await youtube.music.getHomeFeed();
  const initialShelves = mapShelves(home.sections);
  let continuationShelves = [];
  if (home.has_continuation) {
    try {
      continuationShelves = mapShelves((await home.getContinuation()).sections);
    } catch (error) {
      console.warn(`No se pudo ampliar el Inicio de YouTube Music: ${error.message}`);
    }
  }
  const shelves = mergeHomeShelves(initialShelves, continuationShelves);
  await enrichShelfAlbums(shelves, youtube);
  return {
    personalized: Boolean(youtube.session.cookie),
    filters: (home.filters || []).map(plainText).filter(Boolean),
    shelves,
  };
}

export async function getExplore(youtube = getYoutube()) {
  const explore = await youtube.music.getExplore();
  return {
    categories: (explore.top_buttons || []).map((item) => plainText(item.button_text)).filter(Boolean),
    shelves: mapShelves(explore.sections),
  };
}

export async function getRadio(videoId, youtube = getYoutube()) {
  const queue = await youtube.music.getUpNext(videoId, true);
  return {
    title: plainText(queue.title_text) || 'Radio de la canción',
    songs: (queue.contents || []).map(mapBrowseItem).filter((item) => item?.kind === 'song'),
  };
}

export async function getPlaylistQueue(playlistId, youtube = getYoutube()) {
  const playlist = await youtube.music.getPlaylist(playlistId);
  const songs = new Map();
  let page = playlist;

  for (let pageNumber = 0; page && pageNumber < MAX_LIBRARY_PAGES; pageNumber += 1) {
    for (const item of page.items || []) {
      const song = mapBrowseItem(item);
      if (song?.kind === 'song' && !songs.has(song.id)) songs.set(song.id, song);
    }
    if (!page.has_continuation) break;
    try {
      page = await page.getContinuation();
    } catch (error) {
      console.warn(`No se pudo ampliar la playlist ${playlistId}: ${error.message}`);
      break;
    }
  }

  return {
    id: playlistId,
    title: plainText(playlist.header?.title) || 'Playlist',
    description: plainText(playlist.header?.description ?? playlist.header?.subtitle),
    thumbnail: pickThumbnail(playlist.header?.thumbnail ?? playlist.header?.thumbnails)
      || [...songs.values()][0]?.thumbnail
      || null,
    songs: [...songs.values()],
  };
}

function itemCount(value) {
  const digits = String(value || '').match(/\d[\d.,\s]*/)?.[0]?.replace(/[^\d]/g, '');
  return Number(digits) || 0;
}

function libraryCards(page) {
  return [
    ...(page?.contents_memo?.get('MusicTwoRowItem') || []),
    ...(page?.contents_memo?.get('MusicResponsiveListItem') || []),
  ];
}

const continuationItem = (page) => page?.contents_memo?.get('ContinuationItem')?.at(-1);

/** Playlists de una página de la biblioteca, ya mapeadas. */
export function mapLibraryPlaylists(page) {
  const playlists = [];
  for (const card of libraryCards(page)) {
    const playlist = mapBrowseItem(card);
    if (playlist?.kind !== 'playlist') continue;
    playlists.push({
      id: playlist.id,
      title: playlist.title,
      description: playlist.subtitle || '',
      itemCount: itemCount(card.item_count ?? card.song_count ?? playlist.subtitle),
      thumbnail: playlist.thumbnail,
    });
  }
  return playlists;
}

const PLAYLISTS_BROWSE = { browseId: 'FEmusic_liked_playlists', client: 'YTMUSIC' };

/**
 * Una página de playlists leída EN BRUTO, con el mismo método que álbumes, artistas y suscripciones (library.mjs):
 * el token de continuación se busca en la respuesta sin interpretar y vale en los dos formatos de YouTube
 * (`continuationCommand` y `nextContinuationData`). `state` es lo que `next` devolvió antes ({ raw, token, seen }).
 */
async function rawPlaylistsPage(youtube, state) {
  const payload = state ? { continuation: state.token, client: 'YTMUSIC' } : PLAYLISTS_BROWSE;
  const page = await youtube.actions.execute('/browse', payload);
  if (page?.success === false) throw new Error(`YouTube Music respondió HTTP ${page.status_code ?? 'desconocido'}`);
  const items = parseLibraryPage(page, 'playlist');
  const token = continuationToken(page);
  const seen = state?.seen ?? new Set();
  // Una página vacía o un token repetido cortan la cadena (YouTube puede devolver el mismo token en bucle).
  return { items, next: items.length && token && !seen.has(token) ? { raw: true, token, seen: new Set([...seen, token]) } : null };
}

/**
 * Una página de playlists. Sin `previous` es la primera; `next` es lo que hay que pasar para pedir la siguiente.
 *
 * La primera página se interpreta y su continuación es un nodo `ContinuationItem`. Si YouTube la entrega en otro formato,
 * ese nodo no existe y antes la lista se quedaba en la primera página (24 playlists) declarando que no había más. Ahora,
 * sin nodo, se busca el token en bruto y las páginas siguientes se leen en bruto. Si ese respaldo falla, queda la primera
 * página tal cual (nunca peor que antes).
 */
export async function libraryPlaylistsPage(youtube, previous) {
  if (previous?.raw) return rawPlaylistsPage(youtube, previous);
  const page = previous
    ? await continuationItem(previous).endpoint.call(youtube.actions, { client: 'YTMUSIC', parse: true })
    : await youtube.actions.execute('/browse', { ...PLAYLISTS_BROWSE, parse: true });
  const items = mapLibraryPlaylists(page);
  if (continuationItem(page)?.endpoint) return { items, next: page };
  if (previous) return { items, next: null };
  try {
    return { items, next: (await rawPlaylistsPage(youtube, null)).next };
  } catch (error) {
    console.warn(`No se pudo buscar más playlists en bruto: ${error.message}`);
    return { items, next: null };
  }
}

/** Una página de canciones con Me gusta (lista LM). Mismo contrato que libraryPlaylistsPage. */
export async function likedSongsPage(youtube, previous) {
  const page = previous ? await previous.getContinuation() : await youtube.music.getPlaylist('LM');
  const items = [];
  for (const item of page.items || []) {
    const song = mapBrowseItem(item);
    if (song?.kind === 'song') items.push(song);
  }
  return { items, next: page.has_continuation ? page : null };
}

export async function collectLibraryPlaylists(youtube) {
  const playlists = new Map();
  let state = null;

  for (let pageNumber = 0; pageNumber < MAX_LIBRARY_PAGES; pageNumber += 1) {
    let result;
    try {
      result = await libraryPlaylistsPage(youtube, state);
    } catch (error) {
      // Un fallo en la primera página es un error de verdad; ampliar es opcional y deja lo ya recogido.
      if (!pageNumber) throw error;
      console.warn(`No se pudo ampliar la biblioteca de playlists: ${error.message}`);
      break;
    }
    for (const playlist of result.items) {
      if (!playlists.has(playlist.id)) playlists.set(playlist.id, playlist);
    }
    if (!result.next) break;
    state = result.next;
  }
  return [...playlists.values()];
}
export async function collectLikedSongs(youtube) {
  const songs = new Map();
  let page = await youtube.music.getPlaylist('LM');

  for (let pageNumber = 0; page && pageNumber < MAX_LIBRARY_PAGES; pageNumber += 1) {
    for (const item of page.items || []) {
      const song = mapBrowseItem(item);
      if (song?.kind === 'song' && !songs.has(song.id)) songs.set(song.id, song);
    }
    if (!page.has_continuation) break;
    try {
      page = await page.getContinuation();
    } catch (error) {
      console.warn(`No se pudieron ampliar las canciones con Me gusta: ${error.message}`);
      break;
    }
  }
  return [...songs.values()];
}

export function invalidateSessionLibrary(userId) {
  invalidateExtendedLibrary(userId);
}

export async function getSessionLibrary(youtube, { userId, fresh = false, diagnostics } = {}) {
  const [playlists, likedSongs, extended] = await Promise.all([
    collectLibraryPlaylists(youtube),
    collectLikedSongs(youtube),
    getExtendedLibrary(youtube, { userId, fresh, diagnostics }),
  ]);
  return { playlists, likedSongs, ...extended };
}

export async function getRecommendations(videoId, youtube = getYoutube()) {
  const related = await youtube.music.getRelated(videoId);
  return { shelves: mapShelves(related.contents) };
}
