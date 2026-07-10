import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { anchorTopWithin } from '../anchoring'
import CommentCard from './CommentCard'
import CommentComposer from './CommentComposer'

const GAP = 12 // vertical breathing room between stacked cards
const DRAFT_ID = '__draft__'

// Place cards as close to their anchor's vertical position as possible without
// overlapping. The active card wins its exact spot; neighbours are pushed away
// from it (up above, down below) — this is the Google-Docs behaviour. `floor`
// is the lowest allowed top (the Unanchored section, when present, occupies the
// space above it).
function layout(items, activeId, floor = 0) {
  const tops = {}
  if (items.length === 0) return tops
  let pivot = items.findIndex((it) => it.id === activeId)
  if (pivot === -1) pivot = 0 // no active card → just pack from the top down

  tops[items[pivot].id] = Math.max(floor, items[pivot].anchorTop)
  let prevBottom = tops[items[pivot].id] + items[pivot].height
  for (let i = pivot + 1; i < items.length; i++) {
    const top = Math.max(items[i].anchorTop, prevBottom + GAP)
    tops[items[i].id] = top
    prevBottom = top + items[i].height
  }
  let nextTop = tops[items[pivot].id]
  for (let i = pivot - 1; i >= 0; i--) {
    const top = Math.min(items[i].anchorTop, nextTop - GAP - items[i].height)
    tops[items[i].id] = Math.max(floor, top)
    nextTop = tops[items[i].id]
  }
  return tops
}

export default function CommentGutter({
  docRef,
  comments,
  draft,
  activeId,
  hoveredId,
  showResolved,
  agentBacked,
  queuePos,
  reattachId,
  onActivate,
  onHover,
  onResolve,
  onDelete,
  onSetStatus,
  onEdit,
  onReattach,
  onCancelReattach,
  onSaveDraft,
  onCancelDraft,
  contentVersion,
}) {
  const gutterRef = useRef(null)
  const orphansRef = useRef(null) // the in-flow Unanchored section, measured as the layout floor
  const cardRefs = useRef(new Map())
  const [tops, setTops] = useState({})
  const [tick, setTick] = useState(0) // bump to force a re-measure
  const [orphansOpen, setOrphansOpen] = useState(true) // Unanchored section expanded?

  const visible = comments.filter((c) => showResolved || !c.resolved)
  // Orphaned comments have no valid anchor to align to — they live in a
  // dedicated section pinned above the anchored cards.
  const orphaned = visible.filter((c) => c.orphaned)
  const anchored = visible.filter((c) => !c.orphaned)

  // Re-measure on viewport resize (anchor offsets and card heights both shift).
  useEffect(() => {
    const onResize = () => setTick((t) => t + 1)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // Measure anchor positions + rendered card heights, then solve the layout.
  useLayoutEffect(() => {
    const doc = docRef.current
    const gutter = gutterRef.current
    if (!doc || !gutter) return

    const items = []
    for (const c of anchored) {
      const anchorTop = anchorTopWithin(doc, gutter, c.anchor.start, c.anchor.end)
      const el = cardRefs.current.get(c.id)
      if (anchorTop == null || !el) continue
      items.push({ id: c.id, anchorTop, height: el.offsetHeight })
    }
    if (draft) {
      const anchorTop = anchorTopWithin(doc, gutter, draft.start, draft.end)
      const el = cardRefs.current.get(DRAFT_ID)
      if (anchorTop != null && el) {
        items.push({ id: DRAFT_ID, anchorTop, height: el.offsetHeight })
      }
    }
    items.sort((a, b) => a.anchorTop - b.anchorTop)

    const floor = orphansRef.current ? orphansRef.current.offsetHeight + GAP : 0
    const next = layout(items, draft ? DRAFT_ID : activeId, floor)
    setTops((prev) => {
      const keys = Object.keys(next)
      const same =
        keys.length === Object.keys(prev).length &&
        keys.every((k) => Math.abs((prev[k] ?? -1) - next[k]) < 0.5)
      return same ? prev : next
    })
  }, [visible, draft, activeId, hoveredId, reattachId, orphansOpen, contentVersion, tick])

  const setCardRef = (id) => (el) => {
    if (el) cardRefs.current.set(id, el)
    else cardRefs.current.delete(id)
  }

  return (
    <div className="gutter" ref={gutterRef}>
      {orphaned.length > 0 && (
        <div className="orphan-section" ref={orphansRef}>
          <button
            className="orphan-head"
            title="The text these comments were attached to is no longer in the document"
            aria-expanded={orphansOpen}
            onClick={() => setOrphansOpen((v) => !v)}
          >
            <span className="orphan-chevron">{orphansOpen ? '▾' : '▸'}</span>⚠ Unanchored (
            {orphaned.length})
            {orphansOpen && (
              <span className="orphan-head-sub">original text no longer in document</span>
            )}
          </button>
          {orphansOpen &&
            orphaned.map((c) => (
            <CommentCard
              key={c.id}
              comment={c}
              active={c.id === activeId}
              hovered={c.id === hoveredId}
              agentBacked={agentBacked}
              queue={queuePos?.get(c.id)}
              reattaching={c.id === reattachId}
              onActivate={onActivate}
              onHover={onHover}
              onResolve={onResolve}
              onDelete={onDelete}
              onSetStatus={onSetStatus}
              onEdit={onEdit}
              onReattach={onReattach}
              onCancelReattach={onCancelReattach}
            />
          ))}
        </div>
      )}

      {anchored.map((c) => (
        <div
          key={c.id}
          ref={setCardRef(c.id)}
          className="card-slot"
          style={{ top: tops[c.id] ?? c.anchor.start, opacity: tops[c.id] == null ? 0 : 1 }}
        >
          <CommentCard
            comment={c}
            active={c.id === activeId}
            hovered={c.id === hoveredId}
            agentBacked={agentBacked}
            queue={queuePos?.get(c.id)}
            onActivate={onActivate}
            onHover={onHover}
            onResolve={onResolve}
            onDelete={onDelete}
            onSetStatus={onSetStatus}
            onEdit={onEdit}
          />
        </div>
      ))}

      {draft && (
        <div
          ref={setCardRef(DRAFT_ID)}
          className="card-slot"
          style={{ top: tops[DRAFT_ID] ?? 0, opacity: tops[DRAFT_ID] == null ? 0 : 1 }}
        >
          <CommentComposer draft={draft} onSave={onSaveDraft} onCancel={onCancelDraft} />
        </div>
      )}
    </div>
  )
}
