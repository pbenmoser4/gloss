import { useEffect, useRef, useState } from 'react'

// The draft comment, rendered as a card in the gutter aligned to the selection
// (Google-Docs style). Keyboard-first: opens focused, ⌘↵ saves, Esc cancels.
export default function CommentComposer({
  draft,
  agents = [],
  agentBacked = false,
  selectedAgentId,
  onAgentChange,
  onSave,
  onCancel,
}) {
  const [body, setBody] = useState('')
  const ref = useRef(null)

  useEffect(() => {
    // preventScroll: the card is briefly at top:0 before the gutter measures its
    // position — focusing without it would scroll the page up to find it.
    ref.current?.focus({ preventScroll: true })
  }, [])

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onCancel()
    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      if (body.trim()) onSave(body.trim())
    }
  }

  return (
    <div className="card draft active" role="dialog" aria-label="Add comment">
      <div className="card-head">
        <span className="avatar" aria-hidden>
          Y
        </span>
        <span className="card-author">You</span>
      </div>
      <div className="card-quote">{draft.quote}</div>
      <textarea
        ref={ref}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Add a comment…"
        rows={3}
      />
      {agentBacked && agents.length > 0 && (
        <div className="composer-agent-row">
          <label className="composer-agent-label">Route to:</label>
          <select
            className="composer-agent-select"
            value={selectedAgentId || ''}
            onChange={(e) => onAgentChange?.(e.target.value || null)}
          >
            <option value="">Default agent</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="card-actions draft-actions">
        <span className="hint">⌘↵ to save · Esc to cancel</span>
        <button className="ghost" onMouseDown={(e) => e.preventDefault()} onClick={onCancel}>
          Cancel
        </button>
        <button className="primary" disabled={!body.trim()} onClick={() => onSave(body.trim())}>
          Comment
        </button>
      </div>
    </div>
  )
}
