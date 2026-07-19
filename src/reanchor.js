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
// Suggestions (type === 'suggestion') go through `reanchorSuggestion` instead:
// the same fail-loud spirit, but a suggestion also *auto-resolves* once the doc
// text shows the proposal was applied (see that function).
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

// indexOf that only reports a hit when the needle occurs EXACTLY once. A missing
// or ambiguous (>1) match returns -1, so callers fail loud rather than guess.
function uniqueIndexOf(text, needle) {
  if (!needle) return -1
  const first = text.indexOf(needle)
  if (first === -1) return -1
  if (text.indexOf(needle, first + 1) !== -1) return -1 // ambiguous
  return first
}

// Locate `before + core + after` in fullText, tolerating CORRUPTED OUTER
// context. Nearby suggestions bake each other's quoted text into this one's
// stored context, so once a neighbour's edit is applied the outer end of
// `before` (or `after`) describes text that no longer exists — and an exact
// full-needle match fails even though THIS suggestion's own vicinity is clean.
// Trim the context inward (suffix of before, prefix of after), longest total
// surviving context first, and accept the first needle that still matches
// UNIQUELY with at least MIN_CTX flanking chars — the maximal clean inner
// fragments. Never-guess is preserved: no unique match, no hit.
// Returns { index, lb } (match start + surviving before-length) or null.
const MIN_CTX = 8
function tolerantContextIndexOf(fullText, before, core, after) {
  const maxKeep = before.length + after.length
  const minKeep = Math.min(MIN_CTX, maxKeep)
  for (let keep = maxKeep; keep >= minKeep; keep--) {
    for (let lb = Math.min(before.length, keep); lb >= Math.max(0, keep - after.length); lb--) {
      const needle = before.slice(before.length - lb) + core + after.slice(0, keep - lb)
      if (!needle) continue
      const index = uniqueIndexOf(fullText, needle)
      if (index >= 0) return { index, lb }
    }
  }
  return null
}

// Re-anchor / reconcile a single suggestion against the current document text.
// A suggestion carries the original `quote` (empty for a pure insertion), the
// `proposed` replacement (empty for a pure deletion), and `context.before/after`
// — short strings flanking the anchor that survive an edit even when the quote
// itself is consumed. Returns either { comment } (kept, possibly re-anchored, or
// auto-resolved) or { orphan: true } (lost — the caller marks it `orphaned`).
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
    // Ambiguous quote: let the surviving context pick the right occurrence.
    const hit = tolerantContextIndexOf(fullText, before, quote, after)
    if (hit) {
      const start = hit.index + hit.lb
      return { comment: { ...c, anchor: { start, end: start + quote.length } } }
    }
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
    const hit = tolerantContextIndexOf(fullText, before, '', after)
    if (hit) {
      const point = hit.index + hit.lb
      return { comment: { ...c, anchor: { start: point, end: point } } }
    }
  }

  // 2. Applied → auto-resolve. The original is gone and the proposal now sits
  // between the stored context: `before + proposed + after` (for a deletion,
  // proposed is empty, so this is `before + after` — the two sides now adjacent).
  // Tolerant matching so that applying TWO nearby suggestions — each of whose
  // stored context contains the other's since-deleted text — resolves both.
  if ((before || proposed || after) && tolerantContextIndexOf(fullText, before, proposed, after)) {
    return { comment: { ...c, resolved: true, applied: true } }
  }

  // 3. Orphan — never guess.
  return { orphan: true }
}

// Apply a suggestion to raw document text — the write-side twin of
// reanchorSuggestion, sharing its never-guess matching. Locates the quote (or,
// for an insertion, the before/after junction) in `text` and splices in the
// proposal. Works on the RAW markdown even though quote/context came from the
// rendered text: for plain prose the two are identical, and soft line wraps
// carry the same newlines in both. A span that crosses inline formatting won't
// match verbatim and fails loud with { error } — never a guessed splice.
export function applySuggestionToText(text, c) {
  const quote = c.quote || ''
  const proposed = c.proposed || ''
  const before = c.context?.before || ''
  const after = c.context?.after || ''

  if (!quote) {
    const hit = tolerantContextIndexOf(text, before, '', after)
    if (!hit) return { error: 'could not locate the insertion point in the source text' }
    const at = hit.index + hit.lb
    return { text: text.slice(0, at) + proposed + text.slice(at) }
  }

  let start = uniqueIndexOf(text, quote)
  if (start < 0) {
    const hit = tolerantContextIndexOf(text, before, quote, after)
    if (!hit) return { error: 'could not locate the quoted text in the source text' }
    start = hit.index + hit.lb
  }
  return { text: text.slice(0, start) + proposed + text.slice(start + quote.length) }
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
    // Orphaned suggestions carry stale anchors — merging by offset would lie.
    if (c.type === 'suggestion' && !c.resolved && !c.orphaned) open.push(c)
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

// Compute the single changed window between the previous and current document
// text (common prefix / common suffix). Anchors entirely past the window shift
// by the length delta; anchors entirely before it are untouched. This keeps
// NON-UNIQUE quotes below an edit anchored (their quote alone can't relocate
// them, but their exact new offsets are known), still verified — the shifted
// slice must equal the quote, so it can never silently mis-anchor.
function editShift(prevText, fullText) {
  if (prevText == null || prevText === fullText) return null
  let p = 0
  const max = Math.min(prevText.length, fullText.length)
  while (p < max && prevText[p] === fullText[p]) p++
  let s = 0
  while (s < max - p && prevText[prevText.length - 1 - s] === fullText[fullText.length - 1 - s]) s++
  return { endOld: prevText.length - s, delta: fullText.length - prevText.length }
}

export function reanchorComments(comments, fullText, { queueId = null, now, prevText } = {}) {
  const stamp = now || (() => new Date().toISOString())
  let orphanedCount = 0 // newly orphaned this pass (already-orphaned don't count)

  // Pre-shift anchors that sit entirely below the edited window; the per-comment
  // fast paths then verify the shifted offsets exactly and keep them.
  const shift = editShift(prevText, fullText)
  const shifted = (c) => {
    if (!shift || shift.delta === 0 || !c.anchor || c.orphaned) return c
    const { start, end } = c.anchor
    if (start < shift.endOld) return c // before or straddling the edit — leave as-is
    return { ...c, anchor: { start: start + shift.delta, end: end + shift.delta } }
  }

  const next = comments.map(shifted).map((c) => {
    if (c.resolved || c.status === 'working' || c.status === 'done') return c
    // Document-scoped comments (workflow runs on the whole doc) have no anchor
    // to maintain — they can never drift and must never be orphaned.
    if (c.scope === 'document') return c
    // Suggestions re-anchor by quote AND flanking context, and auto-resolve once
    // the doc shows the proposal applied. A lost one orphans first-class too.
    if (c.type === 'suggestion') {
      const res = reanchorSuggestion(c, fullText)
      if (res.comment) return c.orphaned ? stripOrphan(res.comment) : res.comment
      if (c.orphaned) return c // still lost — unchanged, keep identity
      orphanedCount++
      return { ...c, orphaned: true, orphanedAt: stamp() }
    }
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
