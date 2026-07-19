import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { anchorTopWithin } from '../anchoring'
import CommentCard from './CommentCard'
import CommentComposer from './CommentComposer'
import HighlightCard from './HighlightCard'
import SuggestionComposer from './SuggestionComposer'

const GAP = 12 // vertical breathing room between stacked cards
const DRAFT_ID = '__draft__'

// Place cards as close to their anchor's vertical position as possible without
// overlapping. The active card wins its exact spot; neighbours are pushed away
// from it (up above, down below) — this is the Google-Docs behaviour. `floor`
// is the lowest allowed top (the in-flow section — agent highlights header,
// unlocated highlights, unanchored comments — occupies the space above it).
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
    // May go above the floor (even negative) here — the pass below resolves it.
    const top = Math.min(items[i].anchorTop, nextTop - GAP - items[i].height)
    tops[items[i].id] = top
    nextTop = top
  }
  // The floor can make the upward pack impossible (not enough room between the
  // in-flow section and the pivot). Clamping each card to the floor would stack
  // them on the same spot, hiding cards behind one another — instead push the
  // whole run down in order: no overlaps beats the pivot holding its exact spot.
  let flowBottom = floor - GAP
  for (const it of items) {
    const top = Math.max(tops[it.id], flowBottom + GAP)
    tops[it.id] = top
    flowBottom = top + it.height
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
  agents = [],
  draftAgentId,
  onDraftAgentChange,
  queuePos,
  reattachId,
  editReady,
  agentHighlights = [],
  onActivate,
  onHover,
  onResolve,
  onAccept,
  onReject,
  onDelete,
  onSetStatus,
  onEdit,
  onReattach,
  onCancelReattach,
  onActivateHighlight,
  onDismissHighlight,
  onClearHighlights,
  onSaveDraft,
  onCancelDraft,
  contentVersion,
}) {
  const gutterRef = useRef(null)
  const flowRef = useRef(null) // the in-flow header region, measured as the layout floor
  const cardRefs = useRef(new Map())
  const [tops, setTops] = useState({})
  const [tick, setTick] = useState(0) // bump to force a re-measure
  const [orphansOpen, setOrphansOpen] = useState(true) // Unanchored section expanded?

  const visible = comments.filter((c) => showResolved || !c.resolved)
  // Orphaned comments have no valid anchor to align to — they live in a
  // dedicated section pinned above the anchored cards. Document-scoped comments
  // (whole-doc workflow runs) also have no anchor and pin to the flow region.
  const orphaned = visible.filter((c) => c.orphaned)
  const docLevel = visible.filter((c) => !c.orphaned && c.scope === 'document')
  const anchored = visible.filter((c) => !c.orphaned && c.scope !== 'document')
  // Agent highlights: located ones align to their text like comments do;
  // unlocated ones (quote not uniquely in the doc) list in the flow section.
  const located = agentHighlights.filter((h) => h.anchor)
  const unlocated = agentHighlights.filter((h) => !h.anchor)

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
    for (const h of located) {
      const anchorTop = anchorTopWithin(doc, gutter, h.anchor.start, h.anchor.end)
      const el = cardRefs.current.get(h.id)
      if (anchorTop == null || !el) continue
      items.push({ id: h.id, anchorTop, height: el.offsetHeight })
    }
    if (draft) {
      const anchorTop = anchorTopWithin(doc, gutter, draft.start, draft.end)
      const el = cardRefs.current.get(DRAFT_ID)
      if (anchorTop != null && el) {
        items.push({ id: DRAFT_ID, anchorTop, height: el.offsetHeight })
      }
    }
    items.sort((a, b) => a.anchorTop - b.anchorTop)

    // offsetTop includes the flow region's top margin (it clears the sticky tab
    // bar); offsetHeight alone would let anchored cards ride up under the flow.
    const flow = flowRef.current
    const floor = flow ? flow.offsetTop + flow.offsetHeight + GAP : 0
    const next = layout(items, draft ? DRAFT_ID : activeId, floor)
    setTops((prev) => {
      const keys = Object.keys(next)
      const same =
        keys.length === Object.keys(prev).length &&
        keys.every((k) => Math.abs((prev[k] ?? -1) - next[k]) < 0.5)
      return same ? prev : next
    })
  }, [visible, draft, activeId, hoveredId, reattachId, agentHighlights, orphansOpen, contentVersion, tick])

  const setCardRef = (id) => (el) => {
    if (el) cardRefs.current.set(id, el)
    else cardRefs.current.delete(id)
  }

  const hasFlow = agentHighlights.length > 0 || orphaned.length > 0 || docLevel.length > 0

  return (
    <div className="gutter" ref={gutterRef}>
      {hasFlow && (
        <div className="gutter-flow" ref={flowRef}>
          {agentHighlights.length > 0 && (
            <div className="hl-head">
              <span className="hl-head-label">
                ✦ Agent changes ({agentHighlights.length})
              </span>
              <button
                className="hl-clear"
                title="Dismiss all agent highlights"
                onClick={onClearHighlights}
              >
                Clear all
              </button>
            </div>
          )}
          {unlocated.map((h) => (
            <HighlightCard
              key={h.id}
              hl={h}
              active={h.id === activeId}
              hovered={h.id === hoveredId}
              onActivate={onActivateHighlight}
              onHover={onHover}
              onDismiss={onDismissHighlight}
            />
          ))}

          {docLevel.map((c) => (
            <CommentCard
              key={c.id}
              comment={c}
              active={c.id === activeId}
              hovered={c.id === hoveredId}
              agentBacked={agentBacked}
              agents={agents}
              queue={queuePos?.get(c.id)}
              editReady={editReady}
              onActivate={onActivate}
              onHover={onHover}
              onResolve={onResolve}
              onAccept={onAccept}
              onReject={onReject}
              onDelete={onDelete}
              onSetStatus={onSetStatus}
              onEdit={onEdit}
            />
          ))}

          {orphaned.length > 0 && (
            <div className="orphan-section">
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
                    agents={agents}
                    queue={queuePos?.get(c.id)}
                    editReady={editReady}
                    reattaching={c.id === reattachId}
                    onActivate={onActivate}
                    onHover={onHover}
                    onResolve={onResolve}
                    onAccept={onAccept}
                    onReject={onReject}
                    onDelete={onDelete}
                    onSetStatus={onSetStatus}
                    onEdit={onEdit}
                    onReattach={onReattach}
                    onCancelReattach={onCancelReattach}
                  />
                ))}
            </div>
          )}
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
            agents={agents}
            queue={queuePos?.get(c.id)}
            editReady={editReady}
            onActivate={onActivate}
            onHover={onHover}
            onResolve={onResolve}
            onAccept={onAccept}
            onReject={onReject}
            onDelete={onDelete}
            onSetStatus={onSetStatus}
            onEdit={onEdit}
          />
        </div>
      ))}

      {located.map((h) => (
        <div
          key={h.id}
          ref={setCardRef(h.id)}
          className="card-slot"
          style={{ top: tops[h.id] ?? h.anchor.start, opacity: tops[h.id] == null ? 0 : 1 }}
        >
          <HighlightCard
            hl={h}
            active={h.id === activeId}
            hovered={h.id === hoveredId}
            onActivate={onActivateHighlight}
            onHover={onHover}
            onDismiss={onDismissHighlight}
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
            <CommentComposer
              draft={draft}
              agents={agents}
              agentBacked={agentBacked}
              selectedAgentId={draftAgentId}
              onAgentChange={onDraftAgentChange}
              onSave={onSaveDraft}
              onCancel={onCancelDraft}
            />
          )}
        </div>
      )}
    </div>
  )
}
