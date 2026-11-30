import assert from 'node:assert/strict'
import test from 'node:test'
import { createPlaylistMirror, youtubeVideoIds } from './playlistMirror.js'

const httpError = (status, code) => Object.assign(new Error(code), { status, code })
const yt = (id) => ({ id, source: 'youtube' })

function setup(overrides = {}) {
  const calls = []
  const reports = []
  const links = []
  const api = {
    createPlaylist: async (body) => { calls.push(['create', body]); return { playlistId: 'PLcopia12345', partial: false } },
    renamePlaylist: async (id, body) => { calls.push(['rename', id, body]) },
    deletePlaylist: async (id) => { calls.push(['delete', id]) },
    setInPlaylist: async (id, videoId, add) => { calls.push(['set', id, videoId, add]) },
    ...overrides,
  }
  const mirror = createPlaylistMirror({ api, link: async (id, yid) => { links.push([id, yid]) }, report: (m) => reports.push(m) })
  return { mirror, calls, reports, links }
}

test('youtubeVideoIds: solo vídeos de YouTube válidos y sin repetir', () => {
  assert.deepEqual(youtubeVideoIds([yt('dQw4w9WgXcQ'), yt('dQw4w9WgXcQ'), yt('corto'), { id: 'abcdefghijk', source: 'local' }, null]), ['dQw4w9WgXcQ'])
  assert.deepEqual(youtubeVideoIds(undefined), [])
})

test('crear: la copia se crea con las canciones de YouTube y se guarda el vínculo', async () => {
  const { mirror, calls, links } = setup()
  const id = await mirror.create({ id: 'm1', title: 'Mi lista', description: 'd', tracks: [yt('dQw4w9WgXcQ'), { id: 'x', source: 'local' }] })
  assert.equal(id, 'PLcopia12345')
  assert.deepEqual(calls[0], ['create', { title: 'Mi lista', description: 'd', videoIds: ['dQw4w9WgXcQ'] }])
  assert.deepEqual(links, [['m1', 'PLcopia12345']])
  // Ya vinculada: no se vuelve a crear.
  await mirror.create({ id: 'm1', title: 'Mi lista', youtubePlaylistId: 'PLcopia12345' })
  assert.equal(calls.length, 1)
})

test('añadir justo después de crear espera a la copia en vez de perder la canción', async () => {
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const { mirror, calls } = setup({ createPlaylist: async () => { await gate; return { playlistId: 'PLcopia12345' } } })
  const playlist = { id: 'm1', title: 'Mi lista', tracks: [] }
  void mirror.create(playlist)
  const adding = mirror.setTrack(playlist, yt('dQw4w9WgXcQ'), true)
  release()
  assert.equal(await adding, true)
  assert.deepEqual(calls.at(-1), ['set', 'PLcopia12345', 'dQw4w9WgXcQ', true])
})

test('renombrar, quitar y borrar usan la copia; sin vínculo no hacen nada', async () => {
  const { mirror, calls } = setup()
  const linked = { id: 'm1', youtubePlaylistId: 'PLcopia12345' }
  assert.equal(await mirror.rename(linked, { title: 'Nuevo' }), true)
  assert.deepEqual(calls[0], ['rename', 'PLcopia12345', { title: 'Nuevo', description: undefined }])
  assert.equal(await mirror.rename(linked, { artwork: 'x' }), false, 'solo título y descripción')
  assert.equal(await mirror.setTrack(linked, yt('dQw4w9WgXcQ'), false), true)
  assert.equal(await mirror.setTrack(linked, { id: 'abc', source: 'local' }, true), false, 'no son de YouTube')
  assert.equal(await mirror.remove(linked), true)
  assert.deepEqual(calls.at(-1), ['delete', 'PLcopia12345'])

  const solo = { id: 'm2' }
  const before = calls.length
  assert.equal(await mirror.rename(solo, { title: 'x' }), false)
  assert.equal(await mirror.remove(solo), false)
  assert.equal(calls.length, before, 'una playlist solo de Mysic no toca YouTube')
})

test('errores: sin cuenta vinculada en silencio; un fallo real se avisa y no rompe nada', async () => {
  const unlinked = setup({ createPlaylist: async () => { throw httpError(409, 'YOUTUBE_NOT_LINKED') } })
  assert.equal(await unlinked.mirror.create({ id: 'm1', title: 't', tracks: [] }), null)
  assert.deepEqual(unlinked.reports, [])

  const down = setup({ createPlaylist: async () => { throw httpError(502, 'YOUTUBE_EDIT_FAILED') }, deletePlaylist: async () => { throw httpError(502) } })
  assert.equal(await down.mirror.create({ id: 'm1', title: 't', tracks: [] }), null)
  assert.equal(down.reports.length, 1)
  assert.equal(await down.mirror.remove({ id: 'm1', youtubePlaylistId: 'PLcopia12345' }), false)
  assert.equal(down.reports.length, 2)

  const partial = setup({ createPlaylist: async () => ({ playlistId: 'PLcopia12345', partial: true }) })
  assert.equal(await partial.mirror.create({ id: 'm1', title: 't', tracks: [] }), 'PLcopia12345')
  assert.equal(partial.reports.length, 1)
})
