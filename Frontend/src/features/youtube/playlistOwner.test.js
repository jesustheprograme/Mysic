import assert from 'node:assert/strict'
import { test } from 'node:test'
import { libraryOwner, ownerFromDescription, spanishPlaylistMeta } from './playlistOwner.js'

test('el autor sale de la descripción de la biblioteca', () => {
  assert.equal(ownerFromDescription('The adventurer • 33 tracks'), 'The adventurer')
  assert.equal(ownerFromDescription('33 tracks'), '')
  assert.equal(ownerFromDescription(undefined), '')
  assert.equal(libraryOwner([{ description: 'Tormenta • 2 songs', id: 'PL1' }], 'VLPL1'), 'Tormenta')
  assert.equal(libraryOwner([], 'PL1'), '')
})

test('los datos de la página se muestran en español sin tocar el texto del autor', () => {
  assert.equal(spanishPlaylistMeta('Playlist • Private • 2026'), 'Playlist • Privada • 2026')
  assert.equal(spanishPlaylistMeta('My Private songs'), 'My Private songs')
})
