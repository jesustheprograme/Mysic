import assert from 'node:assert/strict'
import test from 'node:test'
import { WARM_BATCH, takeBatch } from './useWarmLazyImages.js'

test('takeBatch pide las carátulas por tandas, en orden y sin pasarse de las que hay', () => {
  const images = Array.from({ length: 30 }, (_, index) => index)
  assert.deepEqual(takeBatch(images), images.slice(0, WARM_BATCH))
  assert.deepEqual(takeBatch(images, 3), [0, 1, 2])
  assert.deepEqual(takeBatch([1, 2], 8), [1, 2])
  assert.deepEqual(takeBatch([], 8), [])
  assert.deepEqual(takeBatch(images, -2), [])
})

test('takeBatch admite una NodeList (cualquier iterable)', () => {
  const list = new Set(['a', 'b', 'c'])
  assert.deepEqual(takeBatch(list, 2), ['a', 'b'])
})
