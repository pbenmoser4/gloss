import { useEffect, useRef, useState } from 'react'

// The draft suggestion, rendered as a card in the gutter aligned to the
// selection (Google-Docs "suggesting" style). Keyboard-first: opens focused,
// ⌘↵ saves, Esc cancels. `onSave` receives the proposed text (which may be empty
// — an empty proposal on a selected range is a deletion).
//
// Three shapes, distinguished by the draft's `quote`:
//   - replacement: quote present, proposal edited from it
//   - deletion:    quote present, proposal cleared to empty
//   - insertion:   quote empty (zero-width anchor), proposal is the inserted text
export default function SuggestionComposer({ draft, onSave, onCancel }) {
  const isInsert = !draft.quote
  const [proposed, setProposed] = useState(isInsert ? '' : draft.quote)
  const ref = useRef(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus({ preventScroll: true })
    // Pre-select the prefilled original so typing immediately replaces it.
    if (!isInsert) el.select()
  }, [isInsert])

  // Insertion needs some text. Replace/delete just has to differ from the
  // original — clearing it to empty is a valid deletion.
  const canSave = isInsert ? proposed.length > 0 : proposed !== draft.quote

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onCancel()
    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      if (canSave) onSave(proposed)
    }
  }

  return (
    <div className="card draft suggestion active" role="dialog" aria-label="Suggest an edit">
      <div className="card-head">
        <span className="avatar" aria-hidden>
          Y
        </span>
        <span className="card-author">You</span>
        <span className="card-kind">suggestion</span>
      </div>
      {isInsert ? (
        <div className="sugg-insert-at">Insert at cursor</div>
      ) : (
        <div className="card-quote sugg-old">{draft.quote}</div>
      )}
      <textarea
        ref={ref}
        value={proposed}
        onChange={(e) => setProposed(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={isInsert ? 'Text to insert…' : 'Proposed replacement (clear to delete)…'}
        rows={3}
      />
      <div className="card-actions draft-actions">
        <span className="hint">⌘↵ to suggest · Esc to cancel</span>
        <button className="ghost" onMouseDown={(e) => e.preventDefault()} onClick={onCancel}>
          Cancel
        </button>
        <button className="primary" disabled={!canSave} onClick={() => onSave(proposed)}>
          {!isInsert && proposed === '' ? 'Suggest deletion' : 'Suggest'}
        </button>
      </div>
    </div>
  )
}
