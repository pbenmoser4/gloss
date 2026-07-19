// applySuggestionToText — the write-side twin of reanchorSuggestion. Same
// never-guess contract: locate the quote (or insertion junction) uniquely,
// splice in the proposal, or fail loud with { error }.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applySuggestionToText, reanchorSuggestion } from '../src/reanchor.js'

const sugg = (over) => ({
  id: 't',
  type: 'suggestion',
  quote: '',
  proposed: '',
  anchor: { start: 0, end: 0 },
  context: { before: '', after: '' },
  ...over,
})

test('replacement: unique quote is swapped for the proposal', () => {
  const r = applySuggestionToText(
    'We ship the beta by end of quarter.',
    sugg({ quote: 'beta', proposed: 'release candidate' }),
  )
  assert.equal(r.text, 'We ship the release candidate by end of quarter.')
})

test('deletion: quote removed, nothing inserted', () => {
  const r = applySuggestionToText(
    'We support three platforms today.',
    sugg({ quote: 'three ', proposed: '', context: { before: 'support ', after: 'platforms' } }),
  )
  assert.equal(r.text, 'We support platforms today.')
})

test('insertion: proposal spliced at the before/after junction', () => {
  const r = applySuggestionToText(
    'Performance is a top priority.',
    sugg({ quote: '', proposed: 'clearly ', context: { before: 'is a ', after: 'top priority' } }),
  )
  assert.equal(r.text, 'Performance is a clearly top priority.')
})

test('ambiguous quote is disambiguated by context', () => {
  const text = 'The first crate held charts. The second crate held charts.'
  const r = applySuggestionToText(
    text,
    sugg({ quote: 'crate', proposed: 'chest', context: { before: 'second ', after: ' held' } }),
  )
  assert.equal(r.text, 'The first crate held charts. The second chest held charts.')
})

test('missing quote fails loud, text untouched', () => {
  const r = applySuggestionToText('Nothing to see here.', sugg({ quote: 'absent', proposed: 'x' }))
  assert.ok(r.error)
  assert.equal(r.text, undefined)
})

test('ambiguous quote with no usable context fails loud', () => {
  const r = applySuggestionToText(
    'crate and crate again',
    sugg({ quote: 'crate', proposed: 'chest' }),
  )
  assert.ok(r.error)
})

test('missing insertion junction fails loud', () => {
  const r = applySuggestionToText(
    'Some unrelated sentence.',
    sugg({ quote: '', proposed: 'x ', context: { before: 'not ', after: 'here' } }),
  )
  assert.ok(r.error)
})

test('round-trip: an applied suggestion auto-resolves on re-anchor', () => {
  // Accept writes the file, then the client re-anchors against the new text —
  // the applied suggestion must read as resolved/applied, not orphaned.
  const before = 'The team will ship the beta by end of quarter.'
  const c = sugg({
    quote: 'beta',
    proposed: 'release candidate',
    context: { before: 'will ship the ', after: ' by end of' },
  })
  const applied = applySuggestionToText(before, c)
  const res = reanchorSuggestion(c, applied.text)
  assert.ok(res.comment)
  assert.equal(res.comment.resolved, true)
  assert.equal(res.comment.applied, true)
})
