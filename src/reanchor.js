// Re-anchoring — the fail-loud heart of live-edit mode.
//
// Once the agent edits the source .md, the "document never changes" invariant is
// broken and stored character offsets can drift. On apply, we re-locate every
// still-open comment by its literal `quote`:
//   - exact UNIQUE match  → update its offsets to the new location (survives)
//   - missing OR ambiguous → orphan it: never guess, never silently mis-anchor.
//     The feedback is preserved as a `HEADLESS_COMMENT> {quote}: {body}` line
//     appended to the reviewer's notes, where the agent still reads it.
//
// Comments that are resolved or mid-dispatch (working/done) are passed through
// untouched — we never orphan a comment the agent is actively acting on just
// because the edit changed its quoted text.
//
// Suggestions (type === 'suggestion') go through `reanchorSuggestion` instead:
// the same fail-loud spirit, but a suggestion also *auto-resolves* once the doc
// text shows the proposal was applied (see that function).
//
// This is deliberately pure (no DOM, no React): App.jsx hands it the flattened
// document text and gets back the next comment list + any orphan lines. That
// keeps the gnarly matching logic unit-testable.

const HEADLESS_PREFIX = 'HEADLESS_COMMENT>'

// indexOf that only reports a hit when the needle occurs EXACTLY once. A missing
// or ambiguous (>1) match returns -1, so callers fail loud rather than guess.
function uniqueIndexOf(text, needle) {
  if (!needle) return -1
  const first = text.indexOf(needle)
  if (first === -1) return -1
  if (text.indexOf(needle, first + 1) !== -1) return -1 // ambiguous
  return first
}

function describeSuggestion(quote, proposed) {
  if (quote && proposed) return `replace "${quote}" with "${proposed}"`
  if (quote) return `delete "${quote}"`
  return `insert "${proposed}"`
}

// Re-anchor / reconcile a single suggestion against the current document text.
// A suggestion carries the original `quote` (empty for a pure insertion), the
// `proposed` replacement (empty for a pure deletion), and `context.before/after`
// — short strings flanking the anchor that survive an edit even when the quote
// itself is consumed. Returns either { comment } (kept, possibly re-anchored, or
// auto-resolved) or { orphan } (a HEADLESS_COMMENT> line to move into notes).
//
// The three outcomes, in priority order:
//   1. Not yet applied — the original is still there → re-anchor, stay open.
//   2. Applied — the original is gone and the proposal now sits between the
//      context → mark resolved (applied). This is the auto-resolve.
//   3. Orphaned — neither a clean original nor a clean applied match → fail loud.
export function reanchorSuggestion(c, fullText) {
  const a = c.anchor || {}
  const before = c.context?.before || ''
  const after = c.context?.after || ''
  const quote = c.quote || ''
  const proposed = c.proposed || ''
  const isInsert = !quote

  // 1. Not yet applied — the original text is still present.
  if (!isInsert) {
    // Fast path: the stored offsets still cover the original, so nothing moved.
    // Return the same reference so callers can skip a needless rewrite.
    if (fullText.slice(a.start, a.end) === quote) return { comment: c }
    const idx = uniqueIndexOf(fullText, quote)
    if (idx >= 0) return { comment: { ...c, anchor: { start: idx, end: idx + quote.length } } }
  } else {
    // Insertion: the point is intact when `before` still abuts `after`. Fast path
    // first (stored point still valid), then relocate by the flanking context.
    if (
      a.start === a.end &&
      before &&
      fullText.slice(a.start - before.length, a.start) === before &&
      fullText.slice(a.start, a.start + after.length) === after
    ) {
      return { comment: c }
    }
    const ba = uniqueIndexOf(fullText, before + after)
    if (ba >= 0) {
      const point = ba + before.length
      return { comment: { ...c, anchor: { start: point, end: point } } }
    }
  }

  // 2. Applied → auto-resolve. The original is gone and the proposal now sits
  // between the stored context: `before + proposed + after` (for a deletion,
  // proposed is empty, so this is `before + after` — the two sides now adjacent).
  const appliedNeedle = before + proposed + after
  if (appliedNeedle && uniqueIndexOf(fullText, appliedNeedle) >= 0) {
    return { comment: { ...c, resolved: true, applied: true } }
  }

  // 3. Orphan — never guess.
  return { orphan: `${HEADLESS_PREFIX} (suggestion) ${describeSuggestion(quote, proposed)}` }
}

// Fold open suggestions whose ranges overlap (or touch) into a single suggestion
// spanning their union — so three overlapping deletions on "for", "this", and
// "for this" become one "for this" deletion. The merged `proposed` is the
// original text across the union with each member's edit applied in start order:
// a deletion contributes nothing, so only the untouched gaps between edits
// survive. Pure; `fullText` is the marker-excluded document text.
export function mergeSuggestions(comments, fullText) {
  const open = []
  const rest = []
  for (const c of comments) {
    if (c.type === 'suggestion' && !c.resolved) open.push(c)
    else rest.push(c)
  }
  if (open.length < 2) return comments
  open.sort((a, b) => a.anchor.start - b.anchor.start || a.anchor.end - b.anchor.end)

  const out = []
  let group = null
  const flush = () => {
    if (!group) return
    out.push(group.length === 1 ? group[0] : combineGroup(group, fullText))
    group = null
  }
  for (const s of open) {
    if (!group) {
      group = [s]
      continue
    }
    const groupEnd = Math.max(...group.map((g) => g.anchor.end))
    if (s.anchor.start <= groupEnd) group.push(s)
    else {
      flush()
      group = [s]
    }
  }
  flush()

  if (out.length === open.length) return comments // nothing merged — keep identity
  return [...rest, ...out]
}

function combineGroup(group, fullText) {
  const minStart = Math.min(...group.map((g) => g.anchor.start))
  const maxEnd = Math.max(...group.map((g) => g.anchor.end))
  const edits = group.slice().sort((a, b) => a.anchor.start - b.anchor.start)
  let result = ''
  let cursor = minStart
  for (const e of edits) {
    if (e.anchor.start > cursor) result += fullText.slice(cursor, e.anchor.start)
    result += e.proposed || ''
    cursor = Math.max(cursor, e.anchor.end)
  }
  if (cursor < maxEnd) result += fullText.slice(cursor, maxEnd)
  // Keep the most-recently authored member's id, so if one was just committed and
  // active, the merged card stays active under the same id.
  const newest = group.reduce((a, b) => ((a.createdAt || '') >= (b.createdAt || '') ? a : b))
  return {
    id: newest.id,
    type: 'suggestion',
    anchor: { start: minStart, end: maxEnd },
    quote: fullText.slice(minStart, maxEnd),
    proposed: result,
    context: {
      before: fullText.slice(Math.max(0, minStart - 30), minStart),
      after: fullText.slice(maxEnd, maxEnd + 30),
    },
    resolved: false,
    createdAt: newest.createdAt,
  }
}

export function reanchorComments(comments, fullText, { queueId = null, now } = {}) {
  const stamp = now || (() => new Date().toISOString())
  const survivors = []
  const orphans = []

  for (const c of comments) {
    if (c.resolved || c.status === 'working' || c.status === 'done') {
      survivors.push(c)
      continue
    }
    if (c.type === 'suggestion') {
      const res = reanchorSuggestion(c, fullText)
      if (res.orphan) orphans.push(res.orphan)
      else survivors.push(res.comment)
      continue
    }
    // Fast path: the stored offsets still cover the exact quote, so this region
    // didn't move — keep them as-is. This is what makes re-anchoring safe to run
    // on every open (idempotent) and correct for a non-unique quote whose
    // position is unchanged: without it, a quote that appears twice would be
    // treated as ambiguous and orphaned even though its anchor was still right.
    const a = c.anchor || {}
    if (c.quote && fullText.slice(a.start, a.end) === c.quote) {
      survivors.push(c)
      continue
    }
    const first = c.quote ? fullText.indexOf(c.quote) : -1
    const unique = first !== -1 && fullText.indexOf(c.quote, first + 1) === -1
    if (unique) {
      survivors.push({ ...c, anchor: { start: first, end: first + c.quote.length } })
    } else {
      orphans.push(`${HEADLESS_PREFIX} ${c.quote}: ${c.body}`)
    }
  }

  let nextComments = survivors
  if (queueId) {
    nextComments = survivors.map((c) =>
      c.id === queueId ? { ...c, status: 'queued', queuedAt: stamp() } : c,
    )
  }

  return { comments: nextComments, orphans }
}

// Append orphan lines to existing notes, matching the in-app spacing rule
// (blank line between the prior notes and the appended block).
export function appendOrphansToNotes(notes, orphans) {
  if (!orphans.length) return notes
  return (notes ? notes + '\n\n' : '') + orphans.join('\n')
}
