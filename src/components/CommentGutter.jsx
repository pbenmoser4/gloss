import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { anchorTopWithin } from '../anchoring'
import CommentCard from './CommentCard'
import CommentComposer from './CommentComposer'

const GAP = 12 // vertical breathing room between stacked cards
const DRAFT_ID = '__draft__'

// Place cards as close to their anchor's vertical position as possible without
// overlapping. The active card wins its exact spot; neighbours are pushed away
// from it (up above, down below) — this is the Google-Docs behaviour.
function layout(items, activeId) {
  const tops = {}
  if (items.length === 0) return tops
  let pivot = items.findIndex((it) => it.id === activeId)
  if (pivot === -1) pivot = 0 // no active card → just pack from the top down

  tops[items[pivot].id] = Math.max(0, items[pivot].anchorTop)
  let prevBottom = tops[items[pivot].id] + items[pivot].height
  for (let i = pivot + 1; i < items.length; i++) {
    const top = Math.max(items[i].anchorTop, prevBottom + GAP)
    tops[items[i].id] = top
    prevBottom = top + items[i].height
  }
  let nextTop = tops[items[pivot].id]
  for (let i = pivot - 1; i >= 0; i--) {
    const top = Math.min(items[i].anchorTop, nextTop - GAP - items[i].height)
    tops[items[i].id] = Math.max(0, top)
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
  onActivate,
  onHover,
  onResolve,
  onDelete,
  onSetStatus,
  onEdit,
  onSaveDraft,
  onCancelDraft,
  contentVersion,
}) {
  const gutterRef = useRef(null)
  const cardRefs = useRef(new Map())
  const [tops, setTops] = useState({})
  const [tick, setTick] = useState(0) // bump to force a re-measure

  const visible = comments.filter((c) => showResolved || !c.resolved)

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
    for (const c of visible) {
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

    const next = layout(items, draft ? DRAFT_ID : activeId)
    setTops((prev) => {
      const keys = Object.keys(next)
      const same =
        keys.length === Object.keys(prev).length &&
        keys.every((k) => Math.abs((prev[k] ?? -1) - next[k]) < 0.5)
      return same ? prev : next
    })
  }, [visible, draft, activeId, hoveredId, contentVersion, tick])

  const setCardRef = (id) => (el) => {
    if (el) cardRefs.current.set(id, el)
    else cardRefs.current.delete(id)
  }

  return (
    <div className="gutter" ref={gutterRef}>
      {visible.map((c) => (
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
