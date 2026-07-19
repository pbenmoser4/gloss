import { useEffect, useRef, useState } from 'react'

export function relTime(iso) {
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return ''
  const s = Math.max(0, (Date.now() - then) / 1000)
  if (s < 45) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  if (s < 604800) return `${Math.floor(s / 86400)}d ago`
  return new Date(iso).toLocaleDateString()
}

const ordinal = (n) => {
  const s = ['th', 'st', 'nd', 'rd']
  const v = n % 100
  return n + (s[(v - 20) % 10] || s[v] || s[0])
}

// A single comment, Google-Docs style: avatar + author + time, the quoted
// anchor text, the body, and hover/active actions. Collapsed unless active.
// In an agent-backed (MCP) session it can be "sent now" to queue it for an edit.
export default function CommentCard({
  comment,
  active,
  hovered,
  agentBacked,
  agents = [],
  queue,
  editReady,
  reattaching,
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
}) {
  const c = comment
  const status = c.status || 'saved'
  const queued = status === 'queued'
  const working = status === 'working'
  const pendingApply = status === 'pending-apply'
  const orphaned = !!c.orphaned && !c.resolved
  const isSuggestion = c.type === 'suggestion'
  // A saved, open item can be "sent now" to the agent — suggestions included.
  const sendable = !c.resolved && status === 'saved'
  // Only plain comments have an editable body; a suggestion is re-proposed by
  // deleting and re-adding. A resolved or in-flight item is never editable —
  // editing one the agent is about to act on, or already did, is racy.
  const editable = sendable && !isSuggestion

  const [editing, setEditing] = useState(false)
  const [body, setBody] = useState(c.body)
  const editRef = useRef(null)

  // Drop out of edit mode if the comment leaves the open state under us (e.g. it
  // gets "sent now" or resolved by another action), so we never strand an editor.
  useEffect(() => {
    if (!editable) setEditing(false)
  }, [editable])

  useEffect(() => {
    if (editing) editRef.current?.focus({ preventScroll: true })
  }, [editing])

  const startEdit = (e) => {
    e.stopPropagation()
    setBody(c.body)
    setEditing(true)
    onActivate(c)
  }
  const cancelEdit = () => {
    setBody(c.body)
    setEditing(false)
  }
  const saveEdit = () => {
    const next = body.trim()
    if (next && next !== c.body) onEdit(c, next)
    setEditing(false)
  }
  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      cancelEdit()
    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      saveEdit()
    }
  }

  return (
    <div
      className={[
        'card',
        active && 'active',
        hovered && 'hovered',
        c.resolved && 'resolved',
        isSuggestion && 'suggestion',
        (queued || working || pendingApply) && 'queued',
        orphaned && 'orphaned',
      ]
        .filter(Boolean)
        .join(' ')}
      onClick={() => onActivate(c)}
      onMouseEnter={() => onHover(c.id)}
      onMouseLeave={() => onHover(null)}
    >
      <div className="card-head">
        <span className="avatar" aria-hidden>
          Y
        </span>
        <span className="card-author">You</span>
        <span className="card-time">{relTime(c.createdAt)}</span>
        {c.editedAt && !c.resolved && <span className="card-time">· edited</span>}
        {c.workflow && <span className="card-wf-tag">⚡ {c.workflow}</span>}
        {c.agentId && (() => {
          const ag = agents.find((a) => a.id === c.agentId)
          return (
            <span className="card-agent-tag" title={ag?.name || c.agentId}>
              → {ag?.name || c.agentId}
            </span>
          )
        })()}
        {c.resolved && (
          <span className="card-resolved-tag">
            {c.applied ? 'Applied' : c.rejected ? 'Rejected' : 'Resolved'}
          </span>
        )}
        {orphaned && <span className="card-orphan-tag">Unanchored</span>}
      </div>

      {isSuggestion ? (
        <div className="card-sugg">
          {c.quote && <span className="sugg-old">{c.quote}</span>}
          {c.quote && c.proposed && <span className="sugg-arrow" aria-hidden>→</span>}
          {c.proposed ? (
            <span className="sugg-new">{c.proposed}</span>
          ) : (
            c.quote && <span className="sugg-del-tag">delete</span>
          )}
        </div>
      ) : c.scope === 'document' ? (
        <div className="card-quote doc-scope">Whole document</div>
      ) : (
        <div className="card-quote">{c.quote}</div>
      )}

      {editing ? (
        <textarea
          ref={editRef}
          className="card-edit"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={onKeyDown}
          onClick={(e) => e.stopPropagation()}
          rows={3}
        />
      ) : (
        c.body && <p className="card-body">{c.body}</p>
      )}

      {working && (
        <div className="queue-badge working">
          {editReady ? '✎ edit ready — apply updates above' : '⟳ working…'}
        </div>
      )}
      {pendingApply && (
        <div className="queue-badge working">✎ edit ready — apply updates above</div>
      )}
      {queued && (
        <div className="queue-badge">
          ⏳ waiting on agent
          {queue?.n ? ` — ${ordinal(queue.n)} in line` : ''}
        </div>
      )}

      {editing ? (
        <div className="card-actions draft-actions">
          <span className="hint">⌘↵ to save · Esc to cancel</span>
          <button className="ghost" onMouseDown={(e) => e.preventDefault()} onClick={cancelEdit}>
            Cancel
          </button>
          <button className="primary" disabled={!body.trim()} onClick={saveEdit}>
            Save
          </button>
        </div>
      ) : reattaching ? (
        <div className="card-actions draft-actions">
          <span className="hint">Select text in the document, then click “Re-attach here”</span>
          <button
            className="ghost"
            onClick={(e) => {
              e.stopPropagation()
              onCancelReattach?.()
            }}
          >
            Cancel
          </button>
        </div>
      ) : (
        <div className="card-actions">
          {orphaned && editable && onReattach && (
            <button
              className="card-action reattach"
              title="Pick a new place in the document for this comment"
              onClick={(e) => {
                e.stopPropagation()
                onReattach(c)
              }}
            >
              📌 Re-attach
            </button>
          )}
          {agentBacked && sendable && (
            <button
              className="card-action send"
              title={
                isSuggestion
                  ? 'Send this suggestion to the agent to apply now'
                  : 'Queue this comment for the agent to edit now'
              }
              onClick={(e) => {
                e.stopPropagation()
                onSetStatus(c, 'queued')
              }}
            >
              ⚡ Send now
            </button>
          )}
          {queued && (
            <button
              className="card-action"
              onClick={(e) => {
                e.stopPropagation()
                onSetStatus(c, 'saved')
              }}
            >
              Cancel send
            </button>
          )}
          {editable && (
            <button className="card-action" onClick={startEdit}>
              Edit
            </button>
          )}
          {isSuggestion && sendable && !orphaned && onAccept && (
            <button
              className="card-action accept"
              title="Apply this suggestion to the document"
              onClick={(e) => {
                e.stopPropagation()
                onAccept(c)
              }}
            >
              ✓ Accept
            </button>
          )}
          {isSuggestion && sendable && onReject && (
            <button
              className="card-action danger"
              title="Dismiss this suggestion without applying it"
              onClick={(e) => {
                e.stopPropagation()
                onReject(c)
              }}
            >
              ✕ Reject
            </button>
          )}
          {(!isSuggestion || c.resolved || !sendable) && (
            <button
              className="card-action"
              onClick={(e) => {
                e.stopPropagation()
                onResolve(c)
              }}
            >
              {c.resolved ? 'Reopen' : 'Resolve'}
            </button>
          )}
          <button
            className="card-action danger"
            onClick={(e) => {
              e.stopPropagation()
              onDelete(c)
            }}
          >
            Delete
          </button>
        </div>
      )}
    </div>
  )
}
