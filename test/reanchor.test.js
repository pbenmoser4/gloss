import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reanchorComments } from '../src/reanchor.js'

const c = (over) => ({ id: 'x', quote: 'q', body: 'b', anchor: { start: 0, end: 1 }, ...over })

test('exact unique match re-anchors offsets to the new location', () => {
  const doc = 'intro\nthe quick brown fox\noutro'
  const { comments, orphanedCount } = reanchorComments([c({ quote: 'quick brown' })], doc)
  assert.equal(orphanedCount, 0)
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
  const { comments, orphanedCount } = reanchorComments([second], doc)
  assert.equal(orphanedCount, 0)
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
  const { comments, orphanedCount } = reanchorComments(input, doc)
  assert.equal(orphanedCount, 0)
  assert.equal(comments[0].anchor.start, doc.indexOf('target line'))
})

test('missing quote is kept as a first-class comment flagged orphaned', () => {
  const { comments, orphanedCount } = reanchorComments(
    [c({ quote: 'gone', body: 'fix this' })],
    'nothing here matches',
    { now: () => 'TS' },
  )
  assert.equal(orphanedCount, 1)
  assert.equal(comments.length, 1)
  assert.equal(comments[0].orphaned, true)
  assert.equal(comments[0].orphanedAt, 'TS')
  assert.equal(comments[0].quote, 'gone') // original quote preserved
  assert.equal(comments[0].body, 'fix this')
})

test('ambiguous quote (appears twice) is orphaned, never guessed', () => {
  const { comments, orphanedCount } = reanchorComments(
    [c({ quote: 'dup', body: 'which one?' })],
    'dup ... dup',
  )
  assert.equal(orphanedCount, 1)
  assert.equal(comments[0].orphaned, true)
})

test('an already-orphaned comment stays orphaned by identity (idempotent, not re-counted)', () => {
  const input = [c({ quote: 'still gone', orphaned: true, orphanedAt: 'T0' })]
  const { comments, orphanedCount } = reanchorComments(input, 'no match here')
  assert.equal(orphanedCount, 0)
  assert.equal(comments[0], input[0]) // same reference — nothing changed
})

test('an orphan whose quote reappears uniquely is un-orphaned with fresh offsets', () => {
  const input = [c({ quote: 'restored text', orphaned: true, orphanedAt: 'T0' })]
  const doc = 'preamble\nthe restored text is back'
  const { comments, orphanedCount } = reanchorComments(input, doc)
  assert.equal(orphanedCount, 0)
  assert.equal(comments[0].orphaned, undefined)
  assert.equal('orphaned' in comments[0], false) // flag removed, not set false
  assert.equal('orphanedAt' in comments[0], false)
  assert.equal(comments[0].anchor.start, doc.indexOf('restored text'))
})

test('an orphan whose quote reappears at its stored offsets is un-orphaned too', () => {
  const doc = 'keep going'
  const input = [c({ quote: 'keep', anchor: { start: 0, end: 4 }, orphaned: true })]
  const { comments } = reanchorComments(input, doc)
  assert.equal('orphaned' in comments[0], false)
  assert.deepEqual(comments[0].anchor, { start: 0, end: 4 })
})

test('resolved / working / done comments pass through untouched even if the quote is gone', () => {
  const input = [
    c({ id: 'r', quote: 'gone', resolved: true }),
    c({ id: 'w', quote: 'gone', status: 'working' }),
    c({ id: 'd', quote: 'gone', status: 'done' }),
  ]
  const { comments, orphanedCount } = reanchorComments(input, 'unrelated text')
  assert.equal(orphanedCount, 0)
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

test('a comment that orphans in the same pass can still be queued (flag travels with it)', () => {
  const input = [c({ id: 'b', quote: 'gone' })]
  const { comments, orphanedCount } = reanchorComments(input, 'no match', { queueId: 'b' })
  assert.equal(orphanedCount, 1)
  assert.equal(comments[0].orphaned, true)
  assert.equal(comments[0].status, 'queued')
})

test('document-scoped comments pass through untouched — never orphaned, never re-anchored', () => {
  // Whole-doc workflow comments have quote '' and anchor {0,0}; without the
  // scope guard the empty quote would look ambiguous and get orphaned.
  const input = [c({ id: 'wf', quote: '', anchor: { start: 0, end: 0 }, scope: 'document' })]
  const { comments, orphanedCount } = reanchorComments(input, 'any text at all')
  assert.equal(orphanedCount, 0)
  assert.equal(comments[0], input[0]) // same reference
})

test('a document-scoped comment can still be queued by queueId', () => {
  const input = [c({ id: 'wf', quote: '', anchor: { start: 0, end: 0 }, scope: 'document' })]
  const { comments } = reanchorComments(input, 'text', { queueId: 'wf', now: () => 'TS' })
  assert.equal(comments[0].status, 'queued')
  assert.equal(comments[0].queuedAt, 'TS')
})

test('input comments are not mutated', () => {
  const input = [c({ quote: 'here', anchor: { start: 99, end: 100 } })]
  const snapshot = structuredClone(input)
  reanchorComments(input, 'here it is')
  assert.deepEqual(input, snapshot)
})
