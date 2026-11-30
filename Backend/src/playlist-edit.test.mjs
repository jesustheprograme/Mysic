import assert from 'node:assert/strict'
import test from 'node:test'
import { addManyPayloads, barePlaylistId, createPayload, createPlaylistEditRoutes, editPayload, findPlaylistId, renameActions, editSucceeded, optionThumbnail, parseAddToPlaylist } from './playlist-edit.mjs'

// Forma de la respuesta de /playlist/get_add_to_playlist (YouTube Music), recortada.
const targetsResponse = {
  contents: [{
    addToPlaylistRenderer: {
      playlists: [
        { playlistAddToOptionRenderer: { playlistId: 'PLmine1', title: { simpleText: 'city pop' }, containsSelectedVideos: 'ALL', privacy: 'PRIVATE' } },
        { playlistAddToOptionRenderer: { playlistId: 'PLmine2', title: { runs: [{ text: 'quizás ' }, { text: 'colección' }] }, containsSelectedVideos: 'NONE', privacy: 'PUBLIC' } },
        { playlistAddToOptionRenderer: { playlistId: 'PLmine1', title: { simpleText: 'repetida' }, containsSelectedVideos: 'NONE' } },
      ],
      actions: [{ addToPlaylistCreateRenderer: { buttonText: { simpleText: 'Nueva playlist' } } }],
    },
  }],
}

test('parseAddToPlaylist: playlists editables, si ya tienen la canción, sin repetidas', () => {
  assert.deepEqual(parseAddToPlaylist(targetsResponse), [
    { id: 'PLmine1', title: 'city pop', contains: true, privacy: 'PRIVATE', thumbnail: null },
    { id: 'PLmine2', title: 'quizás colección', contains: false, privacy: 'PUBLIC', thumbnail: null },
  ])
  assert.deepEqual(parseAddToPlaylist(null), [])
  assert.deepEqual(parseAddToPlaylist({ contents: [] }), [])
})

test('editPayload: añadir sin duplicar y quitar por id de vídeo; el prefijo VL se quita', () => {
  assert.equal(barePlaylistId('VLPLabc'), 'PLabc')
  assert.equal(barePlaylistId('PLabc'), 'PLabc')
  assert.equal(barePlaylistId('VLmine'), 'VLmine', 'solo se quita VL delante de un id de playlist conocido')
  assert.deepEqual(editPayload('VLPLabc', 'dQw4w9WgXcQ', true), {
    playlistId: 'PLabc',
    actions: [{ action: 'ACTION_ADD_VIDEO', addedVideoId: 'dQw4w9WgXcQ', dedupeOption: 'DEDUPE_OPTION_SKIP' }],
  })
  assert.deepEqual(editPayload('PLabc', 'dQw4w9WgXcQ', false).actions, [{ action: 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID', removedVideoId: 'dQw4w9WgXcQ' }])
  assert.equal(editSucceeded({ status: 'STATUS_SUCCEEDED' }), true)
  assert.equal(editSucceeded({ status: 'STATUS_FAILED' }), false)
})

// --- Rutas con un cliente de YouTube falso ---
const ready = (_req, _res, next) => next()
function response() {
  const res = { statusCode: 200, body: null, headers: {}, headersSent: false }
  res.status = (code) => { res.statusCode = code; return res }
  res.json = (body) => { res.body = body; res.headersSent = true; return res }
  res.setHeader = (name, value) => { res.headers[name] = value }
  return res
}
async function run(handlers, req) {
  const res = response()
  for (const handler of handlers) {
    let advanced = false
    await handler(req, res, () => { advanced = true })
    if (!advanced) break
  }
  return res
}
const fakeYoutube = (reply) => {
  const calls = []
  return { calls, actions: { execute: async (endpoint, payload) => { calls.push({ endpoint, payload }); return reply(endpoint, payload) } } }
}

test('rutas: listar, añadir y quitar con la sesión del usuario', async () => {
  const youtube = fakeYoutube((endpoint) => (endpoint === '/playlist/get_add_to_playlist'
    ? { success: true, status_code: 200, data: targetsResponse }
    : { success: true, status_code: 200, data: { status: 'STATUS_SUCCEEDED' } }))
  const routes = createPlaylistEditRoutes({ clientFor: async () => youtube, hasAuth: async () => true, ready })

  const listed = await run(routes.targets, { params: { videoId: 'dQw4w9WgXcQ' } })
  assert.equal(listed.statusCode, 200)
  assert.equal(listed.body.playlists.length, 2)
  assert.deepEqual(youtube.calls[0], { endpoint: '/playlist/get_add_to_playlist', payload: { videoIds: ['dQw4w9WgXcQ'], excludeWatchLater: true, client: 'YTMUSIC' } })

  const added = await run(routes.add, { params: { id: 'PLmine2' }, body: { videoId: 'dQw4w9WgXcQ' } })
  assert.deepEqual(added.body, { ok: true, playlistId: 'PLmine2', videoId: 'dQw4w9WgXcQ', contains: true })
  assert.equal(youtube.calls[1].endpoint, '/browse/edit_playlist')
  assert.equal(youtube.calls[1].payload.actions[0].action, 'ACTION_ADD_VIDEO')

  const removed = await run(routes.remove, { params: { id: 'PLmine1', videoId: 'dQw4w9WgXcQ' } })
  assert.equal(removed.body.contains, false)
  assert.equal(youtube.calls[2].payload.actions[0].action, 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID')
})

test('rutas: entradas no válidas, sin cuenta, playlist ajena y YouTube caído', async () => {
  const denied = fakeYoutube(() => ({ success: true, status_code: 200, data: { status: 'STATUS_FAILED' } }))
  const routes = createPlaylistEditRoutes({ clientFor: async () => denied, hasAuth: async () => true, ready })
  assert.equal((await run(routes.add, { params: { id: 'PL x' }, body: { videoId: 'dQw4w9WgXcQ' } })).statusCode, 400)
  assert.equal((await run(routes.add, { params: { id: 'PLok' }, body: { videoId: 'corto' } })).statusCode, 400)
  assert.equal(denied.calls.length, 0, 'lo no válido no llega a YouTube')
  const notMine = await run(routes.add, { params: { id: 'PLajena' }, body: { videoId: 'dQw4w9WgXcQ' } })
  assert.equal(notMine.statusCode, 403)
  assert.equal(notMine.body.code, 'PLAYLIST_NOT_EDITABLE')

  const unlinked = createPlaylistEditRoutes({ clientFor: async () => null, hasAuth: async () => false, ready })
  assert.equal((await run(unlinked.targets, { params: { videoId: 'dQw4w9WgXcQ' } })).body.code, 'YOUTUBE_NOT_LINKED')
  const transient = createPlaylistEditRoutes({ clientFor: async () => null, hasAuth: async () => true, ready })
  assert.equal((await run(transient.targets, { params: { videoId: 'dQw4w9WgXcQ' } })).statusCode, 503)

  const down = createPlaylistEditRoutes({ clientFor: async () => fakeYoutube(() => ({ success: false, status_code: 500 })), hasAuth: async () => true, ready })
  const failed = await run(down.add, { params: { id: 'PLok' }, body: { videoId: 'dQw4w9WgXcQ' } })
  assert.equal(failed.statusCode, 502)
  assert.equal(failed.body.code, 'YOUTUBE_EDIT_FAILED')
})

test('optionThumbnail: la portada más grande, sea cual sea la forma en que llegue', () => {
  const nested = { thumbnails: [{ thumbnails: [{ url: 'https://i.ytimg.com/small.jpg', width: 48 }, { url: 'https://i.ytimg.com/big.jpg', width: 226 }] }] }
  assert.equal(optionThumbnail(nested), 'https://i.ytimg.com/big.jpg')
  assert.equal(optionThumbnail({ thumbnails: [{ url: 'https://i.ytimg.com/flat.jpg', width: 60 }] }), 'https://i.ytimg.com/flat.jpg')
  assert.equal(optionThumbnail({ thumbnail: { thumbnails: [{ url: 'https://i.ytimg.com/single.jpg' }] } }), 'https://i.ytimg.com/single.jpg')
  assert.equal(optionThumbnail({}), null)
  assert.equal(optionThumbnail({ thumbnails: [{ thumbnails: [{ width: 10 }] }] }), null, 'sin url no hay portada')
  const parsed = parseAddToPlaylist({ a: { playlistAddToOptionRenderer: { playlistId: 'PLx', title: { simpleText: 'Con portada' }, containsSelectedVideos: 'NONE', ...nested } } })
  assert.equal(parsed[0].thumbnail, 'https://i.ytimg.com/big.jpg')
})

// --- Crear, renombrar y borrar playlists en la cuenta de YouTube ---
test('payloads: crear (privada), renombrar, añadir en tandas y encontrar el id', () => {
  assert.deepEqual(createPayload('  Mi lista  '), { title: 'Mi lista', privacyStatus: 'PRIVATE' })
  assert.deepEqual(renameActions({ title: ' Nuevo ', description: 'desc' }), [
    { action: 'ACTION_SET_PLAYLIST_NAME', playlistName: 'Nuevo' },
    { action: 'ACTION_SET_PLAYLIST_DESCRIPTION', playlistDescription: 'desc' },
  ])
  assert.deepEqual(renameActions({ title: '   ' }), [])
  const ids = Array.from({ length: 230 }, (_, i) => `vid${String(i).padStart(8, '0')}`)
  const tandas = addManyPayloads('VLPLabc12345', [...ids, ids[0]])
  assert.deepEqual(tandas.map((t) => t.actions.length), [100, 100, 30], 'tandas de 100 y sin repetidos')
  assert.equal(tandas[0].playlistId, 'PLabc12345')
  assert.equal(findPlaylistId({ a: [{ b: { playlistId: 'VLPLxyz98765' } }] }), 'PLxyz98765')
  assert.equal(findPlaylistId({ nada: 1 }), null)
})

test('rutas: crear una playlist con canciones, renombrarla y borrarla', async () => {
  const youtube = fakeYoutube((endpoint) => (endpoint === '/playlist/create'
    ? { success: true, status_code: 200, data: { playlistId: 'PLnueva12345' } }
    : { success: true, status_code: 200, data: { status: 'STATUS_SUCCEEDED' } }))
  const routes = createPlaylistEditRoutes({ clientFor: async () => youtube, hasAuth: async () => true, ready })

  const created = await run(routes.create, { body: { title: 'Mi lista', description: 'Hola', videoIds: ['dQw4w9WgXcQ', 'dQw4w9WgXcQ', 'corto'] } })
  assert.equal(created.statusCode, 201)
  assert.deepEqual(created.body, { ok: true, playlistId: 'PLnueva12345', added: 1, partial: false })
  assert.equal(youtube.calls[0].endpoint, '/playlist/create')
  assert.deepEqual(youtube.calls[0].payload, { title: 'Mi lista', privacyStatus: 'PRIVATE', client: 'YTMUSIC' })
  assert.equal(youtube.calls[1].payload.actions[0].action, 'ACTION_SET_PLAYLIST_DESCRIPTION')
  assert.equal(youtube.calls[2].payload.actions.length, 1, 'repetidas y no válidas descartadas')

  assert.equal((await run(routes.create, { body: { title: '  ' } })).statusCode, 400)

  const renamed = await run(routes.update, { params: { id: 'PLnueva12345' }, body: { title: 'Otro' } })
  assert.equal(renamed.statusCode, 200)
  assert.equal(youtube.calls.at(-1).payload.actions[0].action, 'ACTION_SET_PLAYLIST_NAME')
  assert.equal((await run(routes.update, { params: { id: 'PLnueva12345' }, body: {} })).statusCode, 400)

  const deleted = await run(routes.destroy, { params: { id: 'PLnueva12345' } })
  assert.equal(deleted.statusCode, 200)
  assert.deepEqual(youtube.calls.at(-1), { endpoint: '/playlist/delete', payload: { playlistId: 'PLnueva12345', client: 'YTMUSIC' } })
  const before = youtube.calls.length
  for (const id of ['LM', 'WL', 'RDCLAK5uy_x', 'OLAK5uy_abcdef1234', 'VLLM']) {
    assert.equal((await run(routes.destroy, { params: { id } })).statusCode, 400, `${id} no se puede borrar`)
  }
  assert.equal(youtube.calls.length, before, 'las listas automáticas no llegan a YouTube')
})

test('rutas: si falla añadir canciones, la playlist creada se conserva y se avisa', async () => {
  const youtube = fakeYoutube((endpoint) => (endpoint === '/playlist/create'
    ? { success: true, status_code: 200, data: { playlistId: 'PLnueva12345' } }
    : { success: true, status_code: 200, data: { status: 'STATUS_FAILED' } }))
  const routes = createPlaylistEditRoutes({ clientFor: async () => youtube, hasAuth: async () => true, ready })
  const created = await run(routes.create, { body: { title: 'Mi lista', videoIds: ['dQw4w9WgXcQ'] } })
  assert.equal(created.statusCode, 201)
  assert.equal(created.body.partial, true)
  assert.equal(created.body.playlistId, 'PLnueva12345')

  const unlinked = createPlaylistEditRoutes({ clientFor: async () => null, hasAuth: async () => false, ready })
  assert.equal((await run(unlinked.create, { body: { title: 'x' } })).body.code, 'YOUTUBE_NOT_LINKED')
})
