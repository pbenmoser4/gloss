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

// A single comment, Google-Docs style: avatar + author + time, the quoted
// anchor text, the body, and hover/active actions. Collapsed unless active.
export default function CommentCard({
  comment,
  active,
  hovered,
  onActivate,
  onHover,
  onResolve,
  onDelete,
}) {
  const c = comment
  return (
    <div
      className={[
        'card',
        active && 'active',
        hovered && 'hovered',
        c.resolved && 'resolved',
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

      <div className="card-actions">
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
