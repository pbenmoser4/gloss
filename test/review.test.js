import { test } from 'node:test'
import assert from 'node:assert/strict'
import { commentsPathFor, describeSuggestion, queuedComments } from '../lib/review.js'

test('commentsPathFor swaps a .md extension (case-insensitive) for .comments.json', () => {
  assert.equal(commentsPathFor('/docs/notes.md'), '/docs/notes.comments.json')
  assert.equal(commentsPathFor('/docs/NOTES.MD'), '/docs/NOTES.comments.json')
})

test('commentsPathFor appends for non-markdown paths', () => {
  assert.equal(commentsPathFor('/docs/readme'), '/docs/readme.comments.json')
})

test('queuedComments keeps only queued status', () => {
  const data = {
    comments: [
      { id: 'a', status: 'queued', queuedAt: '2026-01-01T00:00:02Z' },
      { id: 'b', status: 'saved' },
      { id: 'c', status: 'working' },
      { id: 'd', status: 'done' },
    ],
  }
  assert.deepEqual(queuedComments(data).map((c) => c.id), ['a'])
})

test('queuedComments orders oldest-first by queuedAt, falling back to createdAt', () => {
  const data = {
    comments: [
      { id: 'late', status: 'queued', queuedAt: '2026-01-01T00:00:03Z' },
      { id: 'early', status: 'queued', queuedAt: '2026-01-01T00:00:01Z' },
      { id: 'mid', status: 'queued', createdAt: '2026-01-01T00:00:02Z' },
    ],
  }
  assert.deepEqual(queuedComments(data).map((c) => c.id), ['early', 'mid', 'late'])
})

test('queuedComments tolerates a missing comments array', () => {
  assert.deepEqual(queuedComments({}), [])
})

test('describeSuggestion phrases each edit type for the agent', () => {
  assert.equal(
    describeSuggestion({ quote: 'brown', proposed: 'red' }),
    'replace the quoted text "brown" with "red"',
  )
  assert.equal(describeSuggestion({ quote: 'brown ', proposed: '' }), 'delete the quoted text "brown "')
  assert.match(
    describeSuggestion({ quote: '', proposed: 'brown ', context: { before: 'quick ', after: 'fox' } }),
    /insert "brown " at the point flanked by \.\.\.quick ⟨here⟩fox\.\.\./,
  )
})
