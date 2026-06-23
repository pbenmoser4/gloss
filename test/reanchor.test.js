import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendOrphansToNotes, reanchorComments } from '../src/reanchor.js'

const c = (over) => ({ id: 'x', quote: 'q', body: 'b', anchor: { start: 0, end: 1 }, ...over })

test('exact unique match re-anchors offsets to the new location', () => {
  const doc = 'intro\nthe quick brown fox\noutro'
  const { comments, orphans } = reanchorComments([c({ quote: 'quick brown' })], doc)
  assert.equal(orphans.length, 0)
  const start = doc.indexOf('quick brown')
  assert.deepEqual(comments[0].anchor, { start, end: start + 'quick brown'.length })
})

test('a quote whose text moved gets updated offsets, not the stale ones', () => {
  const before = { start: 0, end: 5 }
  const doc = 'NEW PREAMBLE\nthe target line'
  const { comments } = reanchorComments([c({ quote: 'target line', anchor: before })], doc)
  assert.notDeepEqual(comments[0].anchor, before)
  assert.equal(comments[0].anchor.start, doc.indexOf('target line'))
})

test('a non-unique quote is kept when its stored offset still covers it (no false orphan)', () => {
  // "dup" appears twice; the comment is anchored to the SECOND one. Re-anchoring
  // an unchanged file must not orphan it as "ambiguous" — the offset is valid.
  const doc = 'dup here and dup there'
  const second = c({ id: 's', quote: 'dup', anchor: { start: 13, end: 16 } })
  const { comments, orphans } = reanchorComments([second], doc)
  assert.equal(orphans.length, 0)
  assert.deepEqual(comments[0].anchor, { start: 13, end: 16 })
})

test('an unchanged comment is returned by identity, so callers can skip rewrites', () => {
  const input = [c({ quote: 'keep', anchor: { start: 0, end: 4 } })]
  const { comments } = reanchorComments(input, 'keep going')
  assert.equal(comments[0], input[0]) // same reference — nothing changed
})

test('a stale stored offset (region moved) still relocates by unique quote', () => {
  // Offset 0–11 no longer covers the quote after a prepend → must re-locate.
  const input = [c({ quote: 'target line', anchor: { start: 0, end: 11 } })]
  const doc = 'NEW PREAMBLE\nthe target line'
  const { comments, orphans } = reanchorComments(input, doc)
  assert.equal(orphans.length, 0)
  assert.equal(comments[0].anchor.start, doc.indexOf('target line'))
})

test('missing quote is orphaned to a HEADLESS_COMMENT line and dropped from comments', () => {
  const { comments, orphans } = reanchorComments(
    [c({ quote: 'gone', body: 'fix this' })],
    'nothing here matches',
  )
  assert.equal(comments.length, 0)
  assert.deepEqual(orphans, ['HEADLESS_COMMENT> gone: fix this'])
})

test('ambiguous quote (appears twice) is orphaned, never guessed', () => {
  const { comments, orphans } = reanchorComments(
    [c({ quote: 'dup', body: 'which one?' })],
    'dup ... dup',
  )
  assert.equal(comments.length, 0)
  assert.deepEqual(orphans, ['HEADLESS_COMMENT> dup: which one?'])
})

test('resolved / working / done comments pass through untouched even if the quote is gone', () => {
  const input = [
    c({ id: 'r', quote: 'gone', resolved: true }),
    c({ id: 'w', quote: 'gone', status: 'working' }),
    c({ id: 'd', quote: 'gone', status: 'done' }),
  ]
  const { comments, orphans } = reanchorComments(input, 'unrelated text')
  assert.equal(orphans.length, 0)
  assert.deepEqual(comments, input)
})

test('queueId flips that comment to queued with a timestamp; others are untouched', () => {
  const input = [c({ id: 'a', quote: 'alpha' }), c({ id: 'b', quote: 'beta' })]
  const doc = 'alpha and beta'
  const { comments } = reanchorComments(input, doc, { queueId: 'b', now: () => 'TS' })
  assert.equal(comments.find((x) => x.id === 'a').status, undefined)
  const b = comments.find((x) => x.id === 'b')
  assert.equal(b.status, 'queued')
  assert.equal(b.queuedAt, 'TS')
})

test('an orphaned comment cannot be the one queued — it is gone before queueing', () => {
  const input = [c({ id: 'b', quote: 'gone' })]
  const { comments, orphans } = reanchorComments(input, 'no match', { queueId: 'b' })
  assert.equal(comments.length, 0)
  assert.equal(orphans.length, 1)
})

test('input comments are not mutated', () => {
  const input = [c({ quote: 'here', anchor: { start: 99, end: 100 } })]
  const snapshot = structuredClone(input)
  reanchorComments(input, 'here it is')
  assert.deepEqual(input, snapshot)
})

test('appendOrphansToNotes spacing: blank line only when notes already exist', () => {
  assert.equal(appendOrphansToNotes('', ['A', 'B']), 'A\nB')
  assert.equal(appendOrphansToNotes('prior', ['A']), 'prior\n\nA')
  assert.equal(appendOrphansToNotes('prior', []), 'prior')
})
