import assert from 'node:assert/strict'
import test from 'node:test'
import { runDownloadQueue } from './downloadQueue.js'

test('nunca hay más de `limit` descargas a la vez y se descargan todas', async () => {
  const songs = Array.from({ length: 10 }, (_, index) => ({ id: `s${index}` }))
  let active = 0
  let maxActive = 0
  const done = []
  const { failed } = await runDownloadQueue(songs, {
    limit: 3,
    start: async () => { active += 1; maxActive = Math.max(maxActive, active) },
    finished: async (song) => { await new Promise((resolve) => setTimeout(resolve, 5)); active -= 1; done.push(song.id) },
  })
  assert.equal(maxActive, 3)
  assert.equal(done.length, 10)
  assert.deepEqual(failed, [])
})

test('una canción que no se puede iniciar se anota y la cola sigue', async () => {
  const songs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  const { failed } = await runDownloadQueue(songs, {
    limit: 2,
    start: async (song) => { if (song.id === 'b') throw new Error('429') },
    finished: async () => {},
  })
  assert.deepEqual(failed.map((song) => song.id), ['b'])
})

test('una lista vacía no hace nada', async () => {
  const { failed } = await runDownloadQueue([], { start: async () => { throw new Error('no') }, finished: async () => {} })
  assert.deepEqual(failed, [])
})