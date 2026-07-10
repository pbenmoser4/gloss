// Re-anchoring — the fail-loud heart of live-edit mode.
//
// Once the agent edits the source .md, the "document never changes" invariant is
// broken and stored character offsets can drift. On apply, we re-locate every
// still-open comment by its literal `quote`:
//   - exact UNIQUE match  → update its offsets to the new location (survives)
//   - missing OR ambiguous → mark it `orphaned: true`: never guess, never
//     silently mis-anchor. The comment stays first-class — it keeps its id,
//     body, quote, and resolve/delete lifecycle — it just has no valid anchor.
//     The UI shows orphans in a dedicated "Unanchored" section and offers a
//     re-attach flow; the agent sees the flag in the payload.
//   - an orphan whose quote REAPPEARS uniquely (e.g. the agent restored the
//     text) is automatically un-orphaned with fresh offsets.
//
// Comments that are resolved or mid-dispatch (working/done) are passed through
// untouched — we never orphan a comment the agent is actively acting on just
// because the edit changed its quoted text.
//
// This is deliberately pure (no DOM, no React): App.jsx hands it the flattened
// document text and gets back the next comment list. That keeps the gnarly
// matching logic unit-testable.

// Locate `quote` in `fullText` iff it appears exactly once — the same
// never-guess rule re-anchoring uses. Returns { start, end } or null.
// Agent highlights are anchored with this on every render (they carry no
// stored offsets), so they survive edits for free.
export function locateUnique(fullText, quote) {
  if (!quote) return null
  const first = fullText.indexOf(quote)
  if (first === -1 || fullText.indexOf(quote, first + 1) !== -1) return null
  return { start: first, end: first + quote.length }
}

const stripOrphan = (c) => {
  const { orphaned, orphanedAt, ...rest } = c
  return rest
}

export function reanchorComments(comments, fullText, { queueId = null, now } = {}) {
  const stamp = now || (() => new Date().toISOString())
  let orphanedCount = 0 // newly orphaned this pass (already-orphaned don't count)

  const next = comments.map((c) => {
    if (c.resolved || c.status === 'working' || c.status === 'done') return c
    // Document-scoped comments (workflow runs on the whole doc) have no anchor
    // to maintain — they can never drift and must never be orphaned.
    if (c.scope === 'document') return c
    // Fast path: the stored offsets still cover the exact quote, so this region
    // didn't move — keep them as-is. This is what makes re-anchoring safe to run
    // on every open (idempotent) and correct for a non-unique quote whose
    // position is unchanged: without it, a quote that appears twice would be
    // treated as ambiguous and orphaned even though its anchor was still right.
    const a = c.anchor || {}
    if (c.quote && fullText.slice(a.start, a.end) === c.quote) {
      return c.orphaned ? stripOrphan(c) : c
    }
    const first = c.quote ? fullText.indexOf(c.quote) : -1
    const unique = first !== -1 && fullText.indexOf(c.quote, first + 1) === -1
    if (unique) {
      return { ...stripOrphan(c), anchor: { start: first, end: first + c.quote.length } }
    }
    if (c.orphaned) return c // still lost — unchanged, keep identity
    orphanedCount++
    return { ...c, orphaned: true, orphanedAt: stamp() }
  })

  let nextComments = next
  if (queueId) {
    nextComments = next.map((c) =>
      c.id === queueId ? { ...c, status: 'queued', queuedAt: stamp() } : c,
    )
  }

  return { comments: nextComments, orphanedCount }
}
