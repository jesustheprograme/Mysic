import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanPins, MAX_PINS, placePin, removePin, toPin } from './pinsModel.js'

const pin = (id, kind = 'song') => toPin({ entry: { id, title: id }, kind })

test('toPin toma título, carátula y artistas de cada tipo', () => {
  const song = toPin({ entry: { artists: [{ name: 'Chabuca' }], id: 'a', thumbnail: 't.jpg', title: 'Zaguán' }, kind: 'song' })
  assert.deepEqual([song.key, song.title, song.subtitle, song.image], ['song:a', 'Zaguán', 'Canción · Chabuca', 't.jpg'])
  assert.equal(toPin({ entry: { id: 'x', name: 'Zoé' }, kind: 'artist' }).title, 'Zoé')
})

test('toPin rechaza lo que no se puede fijar', () => {
  assert.equal(toPin(null), null)
  assert.equal(toPin({ entry: { id: 'liked' }, kind: 'special' }), null)
  assert.equal(toPin({ entry: { title: 'sin id' }, kind: 'song' }), null)
})

test('placePin añade, reordena y no duplica', () => {
  const pins = [pin('a'), pin('b'), pin('c')]
  const keys = (list) => list.map((item) => item.entry.id).join('')
  assert.equal(keys(placePin(pins, pin('d'))), 'abcd')
  assert.equal(keys(placePin(pins, pin('c'), 'song:a')), 'cab')
  assert.equal(keys(placePin(pins, pin('a'))), 'bca')
  assert.equal(placePin(pins, pin('a'), 'song:a'), pins)
  assert.equal(keys(removePin(pins, 'song:b')), 'ac')
})

test('hay un máximo y lo mal guardado se descarta', () => {
  const full = Array.from({ length: MAX_PINS }, (_, index) => pin(`s${index}`))
  assert.equal(placePin(full, pin('nuevo')).length, MAX_PINS)
  assert.deepEqual(cleanPins('basura'), [])
  assert.deepEqual(cleanPins([pin('a'), { key: 'song:b' }, null]), [pin('a')])
})

test('una playlist enseña el nombre de quien la hizo', () => {
  const playlist = toPin({ entry: { description: 'Tormenta_YT • 12 tracks', id: 'PL1', title: 'Música variada' }, kind: 'playlist' })
  assert.equal(playlist.subtitle, 'Playlist · Tormenta_YT')
})

test('una playlist de Mysic es del usuario, no de lo que diga su descripción', () => {
  const entry = { description: 'Importada de Spotify · Yom Yom', id: 'm1', songs: [], title: 'Demo' }

  assert.equal(toPin({ entry, kind: 'playlist' }, 'Ana').subtitle, 'Playlist · Ana')
})
