import assert from 'node:assert/strict'
import test from 'node:test'
import { ASMR_SHOWN, asmrDuration, asmrVideos, spanishTitles, withSpanishTitles } from './asmrModel.js'

const browseResponse = (rows) => ({
  contents: { twoColumnBrowseResultsRenderer: { tabs: [
    { tabRenderer: { title: 'Inicio' } },
    { tabRenderer: { selected: true, content: { richGridRenderer: { contents: rows } } } },
  ] } },
})

test('spanishTitles: lee el formato nuevo (lockupViewModel) y el anterior (videoRenderer)', () => {
  const titles = spanishTitles(browseResponse([
    { richItemRenderer: { content: { lockupViewModel: { contentId: 'aaaaaaaaaaa', metadata: { lockupMetadataViewModel: { title: { content: ' Tu novia gótica te calla a besos ' } } } } } } },
    { richItemRenderer: { content: { videoRenderer: { videoId: 'bbbbbbbbbbb', title: { runs: [{ text: 'Chica yandere' }] } } } } },
    { continuationItemRenderer: {} },
    { richItemRenderer: { content: { lockupViewModel: { contentId: 'ccccccccccc' } } } },
  ]))
  assert.deepEqual(titles, { aaaaaaaaaaa: 'Tu novia gótica te calla a besos', bbbbbbbbbbb: 'Chica yandere' })
})

test('spanishTitles: una respuesta rara no rompe nada', () => {
  assert.deepEqual(spanishTitles(undefined), {})
  assert.deepEqual(spanishTitles({}), {})
  assert.deepEqual(spanishTitles(browseResponse('no es una lista')), {})
})

test('withSpanishTitles: cambia solo los títulos que se conocen y no toca el resto', () => {
  const videos = [{ id: 'a', title: 'English', durationSeconds: 5 }, { id: 'b', title: 'Sin traducir' }]
  const shown = withSpanishTitles(videos, { a: 'Español' })
  assert.deepEqual(shown, [{ id: 'a', title: 'Español', durationSeconds: 5 }, { id: 'b', title: 'Sin traducir' }])
  assert.equal(shown[1], videos[1])
  assert.equal(withSpanishTitles(videos, null), videos)
})

test('asmrDuration: minutos y segundos, con horas si las hay, y vacío sin duración', () => {
  assert.equal(asmrDuration(260), '4:20')
  assert.equal(asmrDuration(3909), '1:05:09')
  assert.equal(asmrDuration(59), '0:59')
  assert.equal(asmrDuration(0), '')
  assert.equal(asmrDuration(undefined), '')
  assert.equal(asmrDuration('nada'), '')
})

test('asmrVideos: sin repetidos ni entradas rotas y respetando el orden', () => {
  const songs = [
    { id: 'a', title: 'Uno' },
    { id: 'a', title: 'Uno otra vez' },
    { id: '', title: 'Sin id' },
    { id: 'b' },
    null,
    { id: 'c', title: 'Tres' },
  ]
  assert.deepEqual(asmrVideos(songs).map((song) => song.id), ['a', 'c'])
})

test('asmrVideos: corta en el límite y tolera que no llegue una lista', () => {
  const many = Array.from({ length: 30 }, (_, index) => ({ id: `v${index}`, title: `Vídeo ${index}` }))
  assert.equal(asmrVideos(many).length, ASMR_SHOWN)
  assert.equal(asmrVideos(many, 3).length, 3)
  assert.deepEqual(asmrVideos(undefined), [])
  assert.deepEqual(asmrVideos({}), [])
})
