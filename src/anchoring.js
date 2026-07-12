// Text-offset anchoring.
//
// Because the document is READ-ONLY, character offsets into the rendered plain
// text are permanently stable — they never drift, so no fuzzy re-matching is
// needed. We still persist the literal `quote` alongside the offsets as a
// human/LLM-readable convenience and a sanity check.

// Suggestion markers carry the *proposed* text as real DOM text (so the caret
// can move through it, Google-Docs style), but that text is NOT part of the
// document — it must be invisible to every offset calculation, or it would shift
// the anchors of everything after it. isInMarker lets the walkers skip it.
function isInMarker(node) {
  let el = node.nodeType === 1 ? node : node.parentElement
  while (el && el !== null) {
    if (el.classList && el.classList.contains('gloss-sugg-ins')) return true
    el = el.parentElement
  }
  return false
}

// The document's flattened text with suggestion-marker text excluded — the
// canonical string that stored character offsets index into. Use this anywhere
// you'd otherwise reach for `container.textContent`.
export function flattenText(container) {
  if (!container) return ''
  let s = ''
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  let n
  while ((n = walker.nextNode())) {
    if (!isInMarker(n)) s += n.data
  }
  return s
}

// Character offset of (node, offset) within the flattened (marker-excluded) text
// of `container`. Walks text nodes up to the boundary, skipping marker text and
// handling element-node boundaries (triple-click lands the end at a block edge).
export function getOffsetWithin(container, node, offset) {
  const point = document.createRange()
  try {
    point.setStart(container, 0)
    point.setEnd(node, offset)
  } catch {
    return flattenText(container).length
  }
  let total = 0
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  let n
  while ((n = walker.nextNode())) {
    if (isInMarker(n)) continue
    if (point.comparePoint(n, 0) === 1) break // this node starts after the boundary
    if (point.comparePoint(n, n.length) === 1) {
      // The boundary falls inside this node.
      total += point.endContainer === n ? point.endOffset : n.length
      break
    }
    total += n.length
  }
  return total
}

// Read the current selection as { start, end, quote }, or null if there isn't a
// usable selection inside the document container.
export function getSelectionOffsets(container) {
  const sel = window.getSelection()
  if (!container || !sel || sel.isCollapsed || sel.rangeCount === 0) return null
  const range = sel.getRangeAt(0)
  if (!container.contains(range.commonAncestorContainer)) return null
  const quote = sel.toString().trim()
  if (!quote) return null
  let start = getOffsetWithin(container, range.startContainer, range.startOffset)
  let end = getOffsetWithin(container, range.endContainer, range.endOffset)
  if (start > end) [start, end] = [end, start]
  return { start, end, quote }
}

// Read the current COLLAPSED caret as a flat text offset, or null if there's no
// caret inside the container (or the selection is a range, not a caret). This is
// the insertion-suggestion counterpart to getSelectionOffsets, which
// deliberately rejects collapsed selections.
export function getCaretOffset(container) {
  const sel = window.getSelection()
  if (!container || !sel || sel.rangeCount === 0 || !sel.isCollapsed) return null
  const range = sel.getRangeAt(0)
  if (!container.contains(range.commonAncestorContainer)) return null
  return getOffsetWithin(container, range.startContainer, range.startOffset)
}

// Short strings flanking [start, end) in the flattened text — stored on a
// suggestion so it can be re-anchored (and its application detected) even after
// the quoted text itself is consumed by the agent's edit. See src/reanchor.js.
export function sliceContext(text, start, end, len = 30) {
  return {
    before: text.slice(Math.max(0, start - len), start),
    after: text.slice(end, end + len),
  }
}

// Build a DOM Range spanning [start, end) in the flattened text. Marker text is
// skipped so the offsets line up with getOffsetWithin / flattenText.
export function rangeFromOffsets(container, start, end) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  let total = 0
  let startNode = null
  let startOff = 0
  let endNode = null
  let endOff = 0
  let n
  while ((n = walker.nextNode())) {
    if (isInMarker(n)) continue
    const len = n.textContent.length
    if (startNode === null && total + len >= start) {
      startNode = n
      startOff = start - total
    }
    if (total + len >= end) {
      endNode = n
      endOff = end - total
      break
    }
    total += len
  }
  if (startNode === null || endNode === null) return null
  const range = document.createRange()
  try {
    range.setStart(startNode, Math.max(0, Math.min(startOff, startNode.textContent.length)))
    range.setEnd(endNode, Math.max(0, Math.min(endOff, endNode.textContent.length)))
  } catch {
    return null
  }
  return range
}

// Paint highlights using the CSS Custom Highlight API — no DOM mutation, so it
// never fights React's render. Emphasized comments (active or hovered) and the
// in-progress draft selection get a stronger style. Agent highlights ("here's
// what I changed") paint in their own registries so they read as a different
// voice from the reader's comment highlights. A suggestion's original text
// goes into its own `gloss-suggestion` set, styled as a strikethrough (the
// proposed text is drawn separately by applySuggestionMarkers).
export function applyHighlights(container, comments, emphasizedIds = [], draft = null, agent = []) {
  if (!container || !('highlights' in CSS) || typeof Highlight === 'undefined') return
  const emphasized = new Set(emphasizedIds.filter(Boolean))
  const base = []
  const active = []
  const suggestion = []
  for (const c of comments) {
    if (c.resolved || c.orphaned) continue // orphaned offsets are stale — never paint them
    const r = rangeFromOffsets(container, c.anchor.start, c.anchor.end)
    if (!r) continue
    if (c.type === 'suggestion') {
      // A pure insertion has a zero-width anchor — nothing to strike through.
      if (c.anchor.start !== c.anchor.end) suggestion.push(r)
      continue
    }
    ;(emphasized.has(c.id) ? active : base).push(r)
  }
  if (draft && draft.kind !== 'suggestion') {
    const r = rangeFromOffsets(container, draft.start, draft.end)
    if (r) active.push(r)
  } else if (draft && draft.start !== draft.end) {
    const r = rangeFromOffsets(container, draft.start, draft.end)
    if (r) suggestion.push(r)
  }
  const agentBase = []
  const agentActive = []
  for (const h of agent) {
    if (!h.anchor) continue // quote not (uniquely) present — listed in the panel, never painted
    const r = rangeFromOffsets(container, h.anchor.start, h.anchor.end)
    if (!r) continue
    ;(emphasized.has(h.id) ? agentActive : agentBase).push(r)
  }
  CSS.highlights.set('gloss', new Highlight(...base))
  CSS.highlights.set('gloss-active', new Highlight(...active))
  CSS.highlights.set('gloss-agent', new Highlight(...agentBase))
  CSS.highlights.set('gloss-agent-active', new Highlight(...agentActive))
  CSS.highlights.set('gloss-suggestion', new Highlight(...suggestion))
}

// Draw each suggestion's proposed/inserted text inline, right after its anchor,
// Google-Docs style. The proposed text is REAL DOM text (so the caret can move
// through it as you type), wrapped in a `.gloss-sugg-ins` span that every offset
// walker skips — so it renders inline without shifting the character offsets the
// anchors rely on. Unlike applyHighlights this DOES touch the DOM, so it is
// idempotent (clears prior markers first) and meant to run after each render that
// changes content or the suggestion set.
export function applySuggestionMarkers(container, comments) {
  if (!container) return
  container.querySelectorAll('.gloss-sugg-ins').forEach((el) => el.remove())
  for (const c of comments) {
    if (c.resolved || c.orphaned || c.type !== 'suggestion') continue // orphaned offsets are stale
    const proposed = c.proposed || ''
    if (!proposed) continue // pure deletion: strikethrough only, nothing to insert
    const at = c.anchor?.end
    if (at == null) continue
    const r = rangeFromOffsets(container, at, at)
    if (!r) continue
    r.collapse(false)
    const span = document.createElement('span')
    span.className = 'gloss-sugg-ins'
    span.dataset.suggId = c.id
    span.textContent = proposed
    try {
      r.insertNode(span)
    } catch {
      /* boundary moved mid-render; the next pass re-injects cleanly */
    }
  }
}

// Map a viewport point to a flat text offset within `container`, or null if the
// point isn't over text. Used to detect clicks on a highlighted range.
export function offsetFromPoint(container, x, y) {
  let node = null
  let offset = 0
  if (document.caretPositionFromPoint) {
    const pos = document.caretPositionFromPoint(x, y)
    if (pos) {
      node = pos.offsetNode
      offset = pos.offset
    }
  } else if (document.caretRangeFromPoint) {
    const r = document.caretRangeFromPoint(x, y)
    if (r) {
      node = r.startContainer
      offset = r.startOffset
    }
  }
  if (!node || node.nodeType !== Node.TEXT_NODE || !container.contains(node)) return null
  return getOffsetWithin(container, node, offset)
}

// Vertical offset (px) of an anchor's top edge relative to `refEl`, independent
// of scroll position. Used to align gutter comment cards to their highlights,
// Google-Docs style. Returns null if the range can't be built.
export function anchorTopWithin(container, refEl, start, end) {
  if (!container || !refEl) return null
  const r = rangeFromOffsets(container, start, end)
  if (!r) return null
  const rect = r.getBoundingClientRect()
  if (rect.height === 0 && rect.width === 0) return null
  return rect.top - refEl.getBoundingClientRect().top
}

// Viewport rect of the current selection, for positioning the floating toolbar.
export function selectionRect() {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null
  const rect = sel.getRangeAt(0).getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return null
  return rect
}

export function scrollToOffset(container, start, end) {
  const r = rangeFromOffsets(container, start, end)
  if (!r) return
  const rect = r.getBoundingClientRect()
  const top = window.scrollY + rect.top - window.innerHeight / 3
  window.scrollTo({ top, behavior: 'smooth' })
}
