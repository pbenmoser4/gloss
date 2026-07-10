// Text-offset anchoring.
//
// Because the document is READ-ONLY, character offsets into the rendered plain
// text are permanently stable — they never drift, so no fuzzy re-matching is
// needed. We still persist the literal `quote` alongside the offsets as a
// human/LLM-readable convenience and a sanity check.

// Character offset of (node, offset) within the flattened text of `container`.
// A DOM Range from the container start to the boundary handles every boundary
// kind — including element nodes, which selections produce on a triple-click
// (the end lands at the start of the next block, not in a text node). Summing
// only text nodes would miss that and fall through to the whole document.
export function getOffsetWithin(container, node, offset) {
  const range = document.createRange()
  range.selectNodeContents(container)
  try {
    range.setEnd(node, offset)
  } catch {
    return container.textContent.length
  }
  return range.toString().length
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

// Build a DOM Range spanning [start, end) in the flattened text.
export function rangeFromOffsets(container, start, end) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  let total = 0
  let startNode = null
  let startOff = 0
  let endNode = null
  let endOff = 0
  let n
  while ((n = walker.nextNode())) {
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
// voice from the reader's comment highlights.
export function applyHighlights(container, comments, emphasizedIds = [], draft = null, agent = []) {
  if (!container || !('highlights' in CSS) || typeof Highlight === 'undefined') return
  const emphasized = new Set(emphasizedIds.filter(Boolean))
  const base = []
  const active = []
  for (const c of comments) {
    if (c.resolved || c.orphaned) continue // orphaned offsets are stale — never paint them
    const r = rangeFromOffsets(container, c.anchor.start, c.anchor.end)
    if (!r) continue
    ;(emphasized.has(c.id) ? active : base).push(r)
  }
  if (draft) {
    const r = rangeFromOffsets(container, draft.start, draft.end)
    if (r) active.push(r)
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
