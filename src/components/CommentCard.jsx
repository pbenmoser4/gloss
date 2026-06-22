function relTime(iso) {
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
  queue,
  onActivate,
  onHover,
  onResolve,
  onDelete,
  onSetStatus,
}) {
  const c = comment
  const status = c.status || 'saved'
  const queued = status === 'queued'
  const working = status === 'working'

  return (
    <div
      className={[
        'card',
        active && 'active',
        hovered && 'hovered',
        c.resolved && 'resolved',
        (queued || working) && 'queued',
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
        {c.resolved && <span className="card-resolved-tag">Resolved</span>}
      </div>

      <div className="card-quote">{c.quote}</div>
      <p className="card-body">{c.body}</p>

      {working && <div className="queue-badge working">⟳ working…</div>}
      {queued && (
        <div className="queue-badge">
          ⏳ waiting on agent
          {queue?.n ? ` — ${ordinal(queue.n)} in line` : ''}
        </div>
      )}

      <div className="card-actions">
        {agentBacked && !c.resolved && status === 'saved' && (
          <button
            className="card-action send"
            title="Queue this comment for the agent to edit now"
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
        <button
          className="card-action"
          onClick={(e) => {
            e.stopPropagation()
            onResolve(c)
          }}
        >
          {c.resolved ? 'Reopen' : 'Resolve'}
        </button>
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
    </div>
  )
}
