import assert from 'node:assert/strict'
import test from 'node:test'
import { nextCount } from './useProgressiveCount.js'

test('nextCount: suma de 3 en 3 sin pasarse del total', () => {
  assert.equal(nextCount(3, 14, 3), 6)
  assert.equal(nextCount(12, 14, 3), 14)
  assert.equal(nextCount(14, 14, 3), 14)
  assert.equal(nextCount(3, 2, 3), 2, 'con menos bloques que el lote, solo los que hay')
  assert.equal(nextCount(0, 0, 3), 0)
})
