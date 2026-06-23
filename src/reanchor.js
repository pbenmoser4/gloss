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
// This is deliberately pure (no DOM, no React): App.jsx hands it the flattened
// document text and gets back the next comment list + any orphan lines. That
// keeps the gnarly matching logic unit-testable.

const HEADLESS_PREFIX = 'HEADLESS_COMMENT>'

export function reanchorComments(comments, fullText, { queueId = null, now } = {}) {
  const stamp = now || (() => new Date().toISOString())
  const survivors = []
  const orphans = []

  for (const c of comments) {
    if (c.resolved || c.status === 'working' || c.status === 'done') {
      survivors.push(c)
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
