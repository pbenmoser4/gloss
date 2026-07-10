import { relTime } from './CommentCard'

// An agent "what changed here" marker — the other voice in the gutter. Quote +
// note, dismissible, no resolve lifecycle. A highlight whose quote can't be
// located (uniquely) in the current text renders in the flow section with a
// "not found" tag instead of aligning to a painted range.
export default function HighlightCard({ hl, active, hovered, onActivate, onHover, onDismiss }) {
  return (
    <div
      className={['card', 'hl-card', active && 'active', hovered && 'hovered']
        .filter(Boolean)
        .join(' ')}
      onClick={() => onActivate(hl)}
      onMouseEnter={() => onHover(hl.id)}
      onMouseLeave={() => onHover(null)}
    >
      <div className="card-head">
        <span className="avatar agent" aria-hidden>
          ✦
        </span>
        <span className="card-author">Agent</span>
        <span className="card-time">{relTime(hl.createdAt)}</span>
        {!hl.anchor && (
          <span
            className="card-orphan-tag"
            title="This exact text isn't (uniquely) in the current document"
          >
            Not found
          </span>
        )}
      </div>

      <div className="card-quote hl-quote">{hl.quote}</div>

      {hl.note && <p className="card-body">{hl.note}</p>}

      <div className="card-actions">
        <button
          className="card-action"
          title="Remove this highlight"
          onClick={(e) => {
            e.stopPropagation()
            onDismiss(hl)
          }}
        >
          Dismiss
        </button>
      </div>
    </div>
  )
}
