import { useEffect } from 'react'
import { relTime } from './CommentCard'

const REASON_LABEL = {
  'agent-edit': 'Agent edit',
  revert: 'Revert',
  'session-open': 'Session start',
}

// Dropdown listing this session's change-sets, newest first. `snapshots` come
// from /api/history (newest first); consecutive pairs form the revertable
// change-sets, plus an "All changes this session" entry spanning S0 → now.
export default function ChangesMenu({ snapshots, onView, onClose }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const sets = []
  for (let i = 0; i + 1 < snapshots.length; i++) {
    sets.push({
      from: snapshots[i + 1],
      to: snapshots[i],
      label: REASON_LABEL[snapshots[i].reason] || snapshots[i].reason,
      ts: snapshots[i].ts,
    })
  }
  const oldest = snapshots[snapshots.length - 1]
  const newest = snapshots[0]

  return (
    <div className="changes-overlay" onMouseDown={onClose}>
      <div className="changes-pop" role="menu" onMouseDown={(e) => e.stopPropagation()}>
        <div className="changes-title">Changes this session</div>
        {sets.length === 0 && <div className="changes-empty">No agent edits yet.</div>}
        {sets.map((s) => (
          <button
            key={s.to.id}
            className="changes-item"
            onClick={() => onView({ fromId: s.from.id, toId: s.to.id, label: s.label })}
          >
            <span className="changes-item-label">{s.label}</span>
            <span className="changes-item-time">{relTime(s.ts)}</span>
          </button>
        ))}
        {sets.length > 1 && (
          <button
            className="changes-item all"
            onClick={() =>
              onView({ fromId: oldest.id, toId: newest.id, label: 'All changes', all: true })
            }
          >
            <span className="changes-item-label">All changes this session</span>
          </button>
        )}
      </div>
    </div>
  )
}
