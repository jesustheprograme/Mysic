import assert from 'node:assert/strict'
import test from 'node:test'
import { activeTabKey, buildArtistTabs, nextTabKey, splitReleases } from './artistTabs.js'

const releases = [
  { id: 'a1', releaseType: 'album' },
  { id: 'a2', releaseType: 'album' },
  { id: 'e1', releaseType: 'ep' },
  { id: 's1', releaseType: 'single' },
  { id: 'x1', songCount: 1 },
  { id: 'x2', songCount: 9 },
]

test('splitReleases reparte por tipo; sin tipo, una sola canción es sencillo y el resto álbum', () => {
  const { albums, eps, singles } = splitReleases(releases)
  assert.deepEqual(albums.map((release) => release.id), ['a1', 'a2', 'x2'])
  assert.deepEqual(eps.map((release) => release.id), ['e1'])
  assert.deepEqual(singles.map((release) => release.id), ['s1', 'x1'])
  assert.deepEqual(splitReleases(), { albums: [], eps: [], singles: [] })
})

test('un artista con todo: Canciones, Álbumes, EP, Sencillos, Vídeos y Listas, con su contador', () => {
  const tabs = buildArtistTabs({ playlistCount: 4, releases, songCount: 149, videoCount: 7 })
  assert.deepEqual(tabs.map((tab) => [tab.key, tab.label, tab.count]), [
    ['songs', 'Canciones', 149],
    ['albums', 'Álbumes', 3],
    ['eps', 'EP', 1],
    ['singles', 'Sencillos', 2],
    ['videos', 'Vídeos', 7],
    ['playlists', 'Listas', 4],
  ])
})

test('solo salen las pastillas con contenido', () => {
  assert.deepEqual(buildArtistTabs({ songCount: 10 }).map((tab) => tab.key), ['songs'])
  assert.deepEqual(buildArtistTabs({ releases: [{ id: 'e', releaseType: 'ep' }], songCount: 0 }).map((tab) => tab.key), ['eps'])
  assert.deepEqual(buildArtistTabs({}), [])
})

test('un canal de YouTube: sus vídeos son la primera pastilla y no hay Canciones ni duplicado de Vídeos', () => {
  const tabs = buildArtistTabs({ playlistCount: 12, songCount: 131, videoCount: 5, videosOnly: true })
  assert.deepEqual(tabs.map((tab) => [tab.key, tab.count]), [['videos', 131], ['playlists', 12]])
})

test('activeTabKey conserva la elegida y, si desaparece, vuelve a la primera', () => {
  const tabs = buildArtistTabs({ playlistCount: 1, songCount: 3 })
  assert.equal(activeTabKey(tabs, 'playlists'), 'playlists')
  assert.equal(activeTabKey(tabs, 'albums'), 'songs')
  assert.equal(activeTabKey(tabs, null), 'songs')
  assert.equal(activeTabKey([], 'songs'), null)
})

test('nextTabKey recorre las pastillas con las flechas y da la vuelta', () => {
  const tabs = buildArtistTabs({ playlistCount: 1, songCount: 3, videoCount: 2 })
  assert.equal(nextTabKey(tabs, 'songs', 1), 'videos')
  assert.equal(nextTabKey(tabs, 'playlists', 1), 'songs')
  assert.equal(nextTabKey(tabs, 'songs', -1), 'playlists')
  assert.equal(nextTabKey([], 'songs', 1), null)
})
