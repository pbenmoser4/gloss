import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { anchorTopWithin } from '../anchoring'
import CommentCard from './CommentCard'
import CommentComposer from './CommentComposer'
import SuggestionComposer from './SuggestionComposer'

const GAP = 12 // vertical breathing room between stacked cards
const DRAFT_ID = '__draft__'

// Place each card as close to its anchor's vertical position as possible while
// guaranteeing no two overlap. A single top-down pass: each card sits at its
// anchor, or just below the previous card's bottom if that would collide. This
// never piles cards up at the top (the old pivot algorithm clamped overflow to
// top:0, stacking several on the same spot) — when anchors are clustered the
// cards flow downward in document order instead, Google-Docs style.
function layout(items) {
  const tops = {}
  let prevBottom = -Infinity
  for (const it of items) {
    const top = Math.max(it.anchorTop, prevBottom + GAP)
    tops[it.id] = Math.max(0, top)
    prevBottom = tops[it.id] + it.height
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

    const next = layout(items)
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
          {draft.kind === 'suggestion' ? (
            <SuggestionComposer draft={draft} onSave={onSaveDraft} onCancel={onCancelDraft} />
          ) : (
            <CommentComposer draft={draft} onSave={onSaveDraft} onCancel={onCancelDraft} />
          )}
        </div>
      )}
    </div>
  )
}
