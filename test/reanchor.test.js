import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeSuggestions, reanchorComments, reanchorSuggestion } from '../src/reanchor.js'

const c = (over) => ({ id: 'x', quote: 'q', body: 'b', anchor: { start: 0, end: 1 }, ...over })

// A suggestion helper. `ctx` derives before/after from the doc around the quote
// unless overridden, mirroring how the UI slices context at authoring time.
const sugg = (over) => ({
  id: 's',
  type: 'suggestion',
  quote: '',
  proposed: '',
  anchor: { start: 0, end: 0 },
  context: { before: '', after: '' },
  resolved: false,
  ...over,
})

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

// ── prevText diff-shift ─────────────────────────────────────────────────────

test('an edit ABOVE a non-unique quote shifts its anchor instead of orphaning', () => {
  const prev = 'intro says sideways here\nOLD LONG PARAGRAPH BODY\nWhat went sideways'
  const doc = 'intro says sideways here\nTIGHT\nWhat went sideways'
  const start = prev.lastIndexOf('sideways') // the heading one — quote appears twice
  const input = [c({ quote: 'sideways', anchor: { start, end: start + 8 } })]

  // Without prevText the ambiguous quote orphans (never guess)…
  assert.equal(reanchorComments(input, doc).orphanedCount, 1)

  // …with prevText the anchor shifts by the edit's length delta, verified exactly.
  const { comments, orphanedCount } = reanchorComments(input, doc, { prevText: prev })
  assert.equal(orphanedCount, 0)
  const ns = doc.lastIndexOf('sideways')
  assert.deepEqual(comments[0].anchor, { start: ns, end: ns + 8 })
})

test('diff-shift also carries suggestions below an edit', () => {
  const prev = 'what went sideways, and more\nOLD LONG PARAGRAPH BODY\nWhat went sideways'
  const doc = 'what went sideways, and more\nTIGHT\nWhat went sideways'
  const start = prev.lastIndexOf('sideways')
  const input = [
    sugg({
      quote: 'sideways',
      proposed: 'terribly',
      anchor: { start, end: start + 8 },
      context: { before: 'What went ', after: '' },
    }),
  ]
  const { comments, orphanedCount } = reanchorComments(input, doc, { prevText: prev })
  assert.equal(orphanedCount, 0)
  assert.equal(comments[0].resolved, false)
  const ns = doc.lastIndexOf('sideways')
  assert.deepEqual(comments[0].anchor, { start: ns, end: ns + 8 })
})

test('a quote consumed BY the edit still orphans — diff-shift never guesses', () => {
  const prev = 'keep sideways one\nDELETE ME sideways DELETE ME\nkeep sideways too'
  const doc = 'keep sideways one\nREWRITTEN\nkeep sideways too'
  const start = prev.indexOf('sideways', 18) // the middle one, inside the window
  const input = [c({ quote: 'sideways', anchor: { start, end: start + 8 } })]
  // Its own occurrence is gone and the two survivors are ambiguous → fail loud.
  const { orphanedCount } = reanchorComments(input, doc, { prevText: prev })
  assert.equal(orphanedCount, 1)
})

test('anchors ABOVE the edit are untouched by diff-shift', () => {
  const prev = 'the target line\nOLD TAIL'
  const doc = 'the target line\nNEW LONGER TAIL'
  const input = [c({ quote: 'target line', anchor: { start: 4, end: 15 } })]
  const { comments, orphanedCount } = reanchorComments(input, doc, { prevText: prev })
  assert.equal(orphanedCount, 0)
  assert.deepEqual(comments[0].anchor, { start: 4, end: 15 })
})

// ── Suggestions ────────────────────────────────────────────────────────────

test('replacement not yet applied: stays open, re-anchors by quote', () => {
  const doc = 'NEW PREAMBLE\nthe quick brown fox'
  const s = sugg({
    quote: 'brown',
    proposed: 'red',
    anchor: { start: 0, end: 5 }, // stale offsets after the prepend
    context: { before: 'quick ', after: ' fox' },
  })
  const { comment, orphan } = reanchorSuggestion(s, doc)
  assert.equal(orphan, undefined)
  assert.equal(comment.resolved, false)
  const start = doc.indexOf('brown')
  assert.deepEqual(comment.anchor, { start, end: start + 'brown'.length })
})

test('replacement fast path returns the same reference when nothing moved', () => {
  const doc = 'the quick brown fox'
  const start = doc.indexOf('brown')
  const s = sugg({ quote: 'brown', proposed: 'red', anchor: { start, end: start + 5 } })
  const { comment } = reanchorSuggestion(s, doc)
  assert.equal(comment, s) // identity → caller skips a rewrite
})

test('replacement applied → auto-resolves (original gone, proposal between context)', () => {
  const doc = 'the quick red fox'
  const s = sugg({
    quote: 'brown',
    proposed: 'red',
    anchor: { start: 10, end: 15 },
    context: { before: 'quick ', after: ' fox' },
  })
  const { comment, orphan } = reanchorSuggestion(s, doc)
  assert.equal(orphan, undefined)
  assert.equal(comment.resolved, true)
  assert.equal(comment.applied, true)
})

test('deletion applied → auto-resolves when the two sides become adjacent', () => {
  const doc = 'the quick fox' // "brown " deleted
  const s = sugg({
    quote: 'brown ',
    proposed: '',
    anchor: { start: 10, end: 16 },
    context: { before: 'quick ', after: 'fox' },
  })
  const { comment } = reanchorSuggestion(s, doc)
  assert.equal(comment.resolved, true)
  assert.equal(comment.applied, true)
})

test('deletion not yet applied: stays open, re-anchors by quote', () => {
  const doc = 'the quick brown fox'
  const s = sugg({
    quote: 'brown ',
    proposed: '',
    anchor: { start: 0, end: 6 },
    context: { before: 'quick ', after: 'fox' },
  })
  const { comment } = reanchorSuggestion(s, doc)
  assert.equal(comment.resolved, false)
  assert.equal(comment.anchor.start, doc.indexOf('brown '))
})

test('insertion not yet applied: point intact between before/after, stays open', () => {
  const doc = 'the quick fox'
  const point = doc.indexOf('fox')
  const s = sugg({
    quote: '',
    proposed: 'brown ',
    anchor: { start: point, end: point },
    context: { before: 'quick ', after: 'fox' },
  })
  const { comment, orphan } = reanchorSuggestion(s, doc)
  assert.equal(orphan, undefined)
  assert.equal(comment.resolved, false)
})

test('insertion re-anchors its point when the surrounding text shifts', () => {
  const doc = 'PREAMBLE\nthe quick fox'
  const s = sugg({
    quote: '',
    proposed: 'brown ',
    anchor: { start: 0, end: 0 }, // stale
    context: { before: 'quick ', after: 'fox' },
  })
  const { comment } = reanchorSuggestion(s, doc)
  const point = doc.indexOf('fox')
  assert.deepEqual(comment.anchor, { start: point, end: point })
})

test('insertion applied → auto-resolves (proposal now present between context)', () => {
  const doc = 'the quick brown fox'
  const s = sugg({
    quote: '',
    proposed: 'brown ',
    anchor: { start: 10, end: 10 },
    context: { before: 'quick ', after: 'fox' },
  })
  const { comment } = reanchorSuggestion(s, doc)
  assert.equal(comment.resolved, true)
  assert.equal(comment.applied, true)
})

// Context slices as the UI captures them at authoring time (30 chars each side).
const ctxAt = (text, start, end) => ({
  before: text.slice(Math.max(0, start - 30), start),
  after: text.slice(end, end + 30),
})

test('applying two NEARBY suggestions auto-resolves both despite cross-baked contexts', () => {
  // Each suggestion's stored context contains the OTHER's quoted text, so after
  // both edits land neither full context needle exists — the exact-match rule
  // left both unresolvable (#18). Tolerant matching trims the corrupted outer
  // context and resolves each on its surviving clean fragments.
  const orig =
    'This document sumarizes what went well, what went sideways, and what we would do diferently next time.'
  const applied = 'This document sumarizes what went well, what went and would do diferently next time.'
  const q1 = ' sideways,'
  const p1 = orig.indexOf(q1)
  const s1 = sugg({ id: 's1', quote: q1, anchor: { start: p1, end: p1 + q1.length }, context: ctxAt(orig, p1, p1 + q1.length) })
  const q2 = 'what we '
  const p2 = orig.indexOf(q2, p1) // the later occurrence, after "and "
  const s2 = sugg({ id: 's2', quote: q2, anchor: { start: p2, end: p2 + q2.length }, context: ctxAt(orig, p2, p2 + q2.length) })

  for (const s of [s1, s2]) {
    const { comment, orphan } = reanchorSuggestion(s, applied)
    assert.equal(orphan, undefined, `${s.id} should not orphan`)
    assert.equal(comment.resolved, true, `${s.id} should auto-resolve`)
    assert.equal(comment.applied, true)
  }
})

test('an ambiguous quote re-anchors via its surviving context', () => {
  const doc = 'the intro also says sideways here\nWhat went sideways gamma delta'
  const s = sugg({
    quote: 'sideways',
    proposed: 'terribly',
    anchor: { start: 0, end: 8 }, // stale
    context: { before: 'What went ', after: ' gamma delta' },
  })
  const { comment } = reanchorSuggestion(s, doc)
  assert.equal(comment.resolved, false)
  const start = doc.lastIndexOf('sideways')
  assert.deepEqual(comment.anchor, { start, end: start + 'sideways'.length })
})

test('an insertion point relocates even with a corrupted outer before-context', () => {
  const doc = 'REWRITTEN OPENING and the quick fox jumps'
  const s = sugg({
    quote: '',
    proposed: 'brown ',
    anchor: { start: 0, end: 0 }, // stale
    // Outer half of `before` describes text a neighbouring edit replaced.
    context: { before: 'GONE TEXT the quick ', after: 'fox jumps' },
  })
  const { comment, orphan } = reanchorSuggestion(s, doc)
  assert.equal(orphan, undefined)
  const point = doc.indexOf('fox')
  assert.deepEqual(comment.anchor, { start: point, end: point })
})

test('tolerant matching still fails loud below the minimum-context floor', () => {
  // Only 3 chars of context survive — not enough evidence; never guess.
  const s = sugg({
    quote: 'brown ',
    proposed: '',
    anchor: { start: 0, end: 6 },
    context: { before: 'XXXXXXXXXXXXXXXXXXXXXXXXXXXqu ', after: 'fYYYYYYYYYYYYYYYYYYYYYYYYYYYYY' },
  })
  const { orphan } = reanchorSuggestion(s, 'the qu fox leaps')
  assert.equal(orphan, true)
})

test('suggestion with neither original nor applied match is orphaned, fail-loud', () => {
  const s = sugg({
    quote: 'brown',
    proposed: 'red',
    context: { before: 'quick ', after: ' fox' },
  })
  const { comment, orphan } = reanchorSuggestion(s, 'a totally unrelated document')
  assert.equal(comment, undefined)
  assert.equal(orphan, true)
})

test('a lost suggestion is flagged orphaned first-class by reanchorComments', () => {
  const input = [
    sugg({
      id: 's1',
      quote: 'brown',
      proposed: 'red',
      context: { before: 'quick ', after: ' fox' },
    }),
  ]
  const { comments, orphanedCount } = reanchorComments(input, 'a totally unrelated document', {
    now: () => 'TS',
  })
  assert.equal(orphanedCount, 1)
  assert.equal(comments[0].orphaned, true)
  assert.equal(comments[0].orphanedAt, 'TS')
  assert.equal(comments[0].id, 's1') // stays first-class, identity kept
})

test('mergeSuggestions folds three overlapping deletions into one', () => {
  const doc = 'We support for this release.'
  const f = doc.indexOf('for')
  const t = doc.indexOf('this')
  const input = [
    sugg({ id: 'for', quote: 'for', proposed: '', anchor: { start: f, end: f + 3 }, createdAt: '1' }),
    sugg({ id: 'this', quote: 'this', proposed: '', anchor: { start: t, end: t + 4 }, createdAt: '2' }),
    sugg({
      id: 'forthis',
      quote: 'for this',
      proposed: '',
      anchor: { start: f, end: t + 4 },
      createdAt: '3',
    }),
  ]
  const out = mergeSuggestions(input, doc)
  const suggestions = out.filter((c) => c.type === 'suggestion')
  assert.equal(suggestions.length, 1)
  assert.equal(suggestions[0].id, 'forthis') // newest id survives
  assert.deepEqual(suggestions[0].anchor, { start: f, end: t + 4 })
  assert.equal(suggestions[0].quote, 'for this')
  assert.equal(suggestions[0].proposed, '') // full deletion
})

test('mergeSuggestions leaves non-overlapping suggestions and comments untouched', () => {
  const doc = 'alpha beta gamma'
  const input = [
    sugg({ id: 'a', quote: 'alpha', proposed: 'ALPHA', anchor: { start: 0, end: 5 } }),
    sugg({ id: 'g', quote: 'gamma', proposed: '', anchor: { start: 11, end: 16 } }),
    { id: 'c', quote: 'beta', body: 'note', anchor: { start: 6, end: 10 }, resolved: false },
  ]
  const out = mergeSuggestions(input, doc)
  assert.equal(out, input) // identity preserved — nothing merged
})

test('mergeSuggestions composes an overlapping replacement + deletion over the union', () => {
  const doc = 'the quick brown fox'
  // replace "quick" → "swift", and delete "brown " — ranges are adjacent/touching.
  const input = [
    sugg({ id: 'r', quote: 'quick', proposed: 'swift', anchor: { start: 4, end: 9 }, createdAt: '1' }),
    sugg({ id: 'd', quote: ' brown', proposed: '', anchor: { start: 9, end: 15 }, createdAt: '2' }),
  ]
  const out = mergeSuggestions(input, doc)
  const s = out.filter((c) => c.type === 'suggestion')
  assert.equal(s.length, 1)
  assert.deepEqual(s[0].anchor, { start: 4, end: 15 })
  assert.equal(s[0].quote, 'quick brown')
  assert.equal(s[0].proposed, 'swift') // "quick"→"swift" kept, " brown" deleted
})

test('reanchorComments routes suggestions: applied one auto-resolves in the batch', () => {
  const doc = 'the quick red fox'
  const input = [
    sugg({
      id: 's1',
      quote: 'brown',
      proposed: 'red',
      anchor: { start: 10, end: 15 },
      context: { before: 'quick ', after: ' fox' },
    }),
  ]
  const { comments, orphanedCount } = reanchorComments(input, doc)
  assert.equal(orphanedCount, 0)
  assert.equal(comments[0].resolved, true)
})
