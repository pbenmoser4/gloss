import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeSidecar } from '../src/merge.js'

const payload = (over = {}) => ({
  version: 1,
  file: 'doc.md',
  notes: '',
  comments: [],
  highlights: [],
  ...over,
})

test('a done+resolved comment in the file is never downgraded by a stale UI write', () => {
  // Server flipped the dispatched comment; UI still thinks it is working.
  const ui = payload({ comments: [{ id: 'a', body: 'x', status: 'working' }] })
  const file = { comments: [{ id: 'a', body: 'x', status: 'done', resolved: true }] }
  const merged = mergeSidecar(ui, file)
  assert.equal(merged.comments[0].status, 'done')
  assert.equal(merged.comments[0].resolved, true)
})

test('a UI-side resolve wins over a stale file copy (no downgrade the other way)', () => {
  const ui = payload({ comments: [{ id: 'a', body: 'x', resolved: true }] })
  const file = { comments: [{ id: 'a', body: 'x', resolved: false }] }
  const merged = mergeSidecar(ui, file)
  assert.equal(merged.comments[0].resolved, true)
})

test('ordinary UI edits pass through untouched', () => {
  const ui = payload({ comments: [{ id: 'a', body: 'edited text', status: 'saved' }] })
  const file = { comments: [{ id: 'a', body: 'old text', status: 'saved' }] }
  const merged = mergeSidecar(ui, file)
  assert.equal(merged.comments[0].body, 'edited text')
})

test('a UI deletion stays deleted — merge never resurrects comments', () => {
  const ui = payload({ comments: [] })
  const file = { comments: [{ id: 'gone', body: 'x', status: 'done', resolved: true }] }
  const merged = mergeSidecar(ui, file)
  assert.deepEqual(merged.comments, [])
})

test('an unseen agent highlight in the file is preserved through a UI write', () => {
  const ui = payload({ highlights: [] })
  const file = { highlights: [{ id: 'new', quote: 'q', note: 'n' }] }
  const merged = mergeSidecar(ui, file, new Set())
  assert.deepEqual(merged.highlights.map((h) => h.id), ['new'])
})

test('a seen-but-omitted highlight was dismissed on purpose — not resurrected', () => {
  const ui = payload({ highlights: [] })
  const file = { highlights: [{ id: 'dismissed', quote: 'q', note: 'n' }] }
  const merged = mergeSidecar(ui, file, new Set(['dismissed']))
  assert.deepEqual(merged.highlights, [])
})

test('UI highlights and unseen file highlights combine without duplicates', () => {
  const ui = payload({ highlights: [{ id: 'kept', quote: 'a', note: '' }] })
  const file = {
    highlights: [
      { id: 'kept', quote: 'a', note: '' },
      { id: 'fresh', quote: 'b', note: '' },
    ],
  }
  const merged = mergeSidecar(ui, file, new Set(['kept']))
  assert.deepEqual(merged.highlights.map((h) => h.id), ['kept', 'fresh'])
})

test('tolerates a file with no comments/highlights keys', () => {
  const ui = payload({ comments: [{ id: 'a', body: 'x' }] })
  const merged = mergeSidecar(ui, {}, new Set())
  assert.equal(merged.comments.length, 1)
  assert.deepEqual(merged.highlights, [])
})
