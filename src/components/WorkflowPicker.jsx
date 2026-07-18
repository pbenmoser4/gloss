import { useEffect, useRef, useState } from 'react'

// Command-palette-style picker for agentic workflows (⌘⇧K). Keyboard-first:
// type to filter, ↑↓ to move, ↵ to run, Esc to close. Purely presentational —
// App owns the captured selection and what "run" does.
export default function WorkflowPicker({ workflows, agents = [], agentBacked = false, scopeLabel, onRun, onClose }) {
  const [filter, setFilter] = useState('')
  const [index, setIndex] = useState(0)
  const inputRef = useRef(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const q = filter.trim().toLowerCase()
  const matches = workflows.filter(
    (w) => !q || w.name.toLowerCase().includes(q) || (w.hint || '').toLowerCase().includes(q),
  )
  const sel = Math.min(index, Math.max(0, matches.length - 1))

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setIndex((i) => Math.min(i + 1, matches.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setIndex((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (matches[sel]) onRun(matches[sel])
    }
  }

  return (
    <div className="wf-overlay" onMouseDown={onClose}>
      <div
        className="wf-palette"
        role="dialog"
        aria-label="Run a workflow"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="wf-scope">
          Run on: <strong>{scopeLabel}</strong>
        </div>
        <input
          ref={inputRef}
          className="wf-filter"
          placeholder="Filter workflows…"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value)
            setIndex(0)
          }}
          onKeyDown={onKeyDown}
        />
        <div className="wf-list" role="listbox">
          {matches.length === 0 && <div className="wf-empty">No matching workflow</div>}
          {matches.map((w, i) => (
            <button
              key={w.name}
              role="option"
              aria-selected={i === sel}
              className={`wf-item${i === sel ? ' selected' : ''}`}
              onMouseEnter={() => setIndex(i)}
              onClick={() => onRun(w)}
            >
              <span className="wf-item-name">⚡ {w.name}</span>
              {w.hint && <span className="wf-item-hint">{w.hint}</span>}
              {agentBacked && w.agentId && (() => {
                const ag = agents.find((a) => a.id === w.agentId)
                return ag ? (
                  <span className="wf-agent-badge" title={ag.name}>
                    {ag.spec?.type ?? 'agent'}
                  </span>
                ) : null
              })()}
            </button>
          ))}
        </div>
        <div className="wf-foot">
          <kbd>↑↓</kbd> choose · <kbd>↵</kbd> run · <kbd>esc</kbd> close
        </div>
      </div>
    </div>
  )
}
