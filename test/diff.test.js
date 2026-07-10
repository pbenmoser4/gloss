import { test } from 'node:test'
import assert from 'node:assert/strict'
import { diffBlocks, hunksFromOps, invertChange, joinBlocks, splitBlocks } from '../src/diff.js'

const doc = (...blocks) => blocks.join('\n\n')

test('splitBlocks splits on blank lines, tolerating extra blanks and CRLF', () => {
  assert.deepEqual(splitBlocks('a\n\nb\n\n\nc'), ['a', 'b', 'c'])
  assert.deepEqual(splitBlocks('a\r\n\r\nb'), ['a', 'b'])
  assert.deepEqual(splitBlocks(''), [])
  assert.equal(joinBlocks(['a', 'b']), 'a\n\nb')
})

test('identical documents diff to all-same ops', () => {
  const ops = diffBlocks(doc('# t', 'body'), doc('# t', 'body'))
  assert.deepEqual(ops.map((o) => o.type), ['same', 'same'])
})

test('a replaced block yields removed+added at the same spot', () => {
  const ops = diffBlocks(doc('a', 'OLD', 'c'), doc('a', 'NEW', 'c'))
  assert.deepEqual(ops.map((o) => o.type), ['same', 'removed', 'added', 'same'])
})

test('pure insert and pure delete', () => {
  assert.deepEqual(diffBlocks(doc('a', 'c'), doc('a', 'b', 'c')).map((o) => o.type), [
    'same',
    'added',
    'same',
  ])
  assert.deepEqual(diffBlocks(doc('a', 'b', 'c'), doc('a', 'c')).map((o) => o.type), [
    'same',
    'removed',
    'same',
  ])
})

test('hunksFromOps groups changed runs with their preceding context', () => {
  const ops = diffBlocks(doc('a', 'OLD', 'c', 'd'), doc('a', 'NEW', 'c'))
  const hunks = hunksFromOps(ops)
  assert.equal(hunks.length, 2)
  assert.deepEqual(hunks[0], { removed: ['OLD'], added: ['NEW'], contextBefore: 'a' })
  assert.deepEqual(hunks[1], { removed: ['d'], added: [], contextBefore: 'c' })
})

test('invertChange reverts a replacement when the region is untouched', () => {
  const before = doc('a', 'OLD', 'c')
  const after = doc('a', 'NEW', 'c')
  const r = invertChange(before, after, after)
  assert.equal(r.content, before)
  assert.equal(r.applied, 1)
  assert.equal(r.skipped, 0)
})

test('invertChange leaves later edits elsewhere intact (the selective-revert case)', () => {
  const before = doc('a', 'OLD', 'c')
  const after = doc('a', 'NEW', 'c')
  // A later change edited block c → c2; reverting change 1 must keep c2.
  const current = doc('a', 'NEW', 'c2')
  const r = invertChange(before, after, current)
  assert.equal(r.content, doc('a', 'OLD', 'c2'))
  assert.equal(r.applied, 1)
})

test('invertChange skips a hunk whose region was edited since — never guesses', () => {
  const before = doc('a', 'OLD', 'c')
  const after = doc('a', 'NEW', 'c')
  const current = doc('a', 'NEWER-STILL', 'c') // NEW is gone
  const r = invertChange(before, after, current)
  assert.equal(r.content, current)
  assert.equal(r.applied, 0)
  assert.equal(r.skipped, 1)
})

test('invertChange re-inserts a pure deletion after its context block', () => {
  const before = doc('a', 'b', 'c')
  const after = doc('a', 'c')
  const current = doc('a', 'c', 'd') // later append elsewhere
  const r = invertChange(before, after, current)
  assert.equal(r.content, doc('a', 'b', 'c', 'd'))
  assert.equal(r.applied, 1)
})

test('invertChange restores a deletion at the document start', () => {
  const before = doc('intro', 'a')
  const after = doc('a')
  const r = invertChange(before, after, after)
  assert.equal(r.content, before)
  assert.equal(r.applied, 1)
})

test('an ambiguous footprint (duplicate blocks) is skipped, not guessed', () => {
  const before = doc('a', 'OLD', 'c')
  const after = doc('a', 'NEW', 'c')
  const current = doc('a', 'NEW', 'x', 'NEW', 'c') // NEW appears twice now
  const r = invertChange(before, after, current)
  assert.equal(r.content, current)
  assert.equal(r.skipped, 1)
})

test('multi-hunk changes apply independently', () => {
  const before = doc('h', 'one', 'mid', 'two', 'tail')
  const after = doc('h', 'ONE', 'mid', 'TWO', 'tail')
  // Second hunk's region was edited again; first still applies.
  const current = doc('h', 'ONE', 'mid', 'TWO-MORE', 'tail')
  const r = invertChange(before, after, current)
  assert.equal(r.content, doc('h', 'one', 'mid', 'TWO-MORE', 'tail'))
  assert.equal(r.applied, 1)
  assert.equal(r.skipped, 1)
})
