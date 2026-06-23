// Pure helpers behind the Claude Code hooks that drive live-edit mode.
//
// Kept free of fs / process / network so the decision logic — which session is
// "live", which sessions a given edit touches, and how a hook is written into
// settings.json — is unit-testable. bin/gloss.js does the actual I/O and calls
// these.

// The Stop hook's loop guarantee: of all session blobs, find the one this
// agent's turn belongs to. A stdio MCP server can't learn its Claude session_id,
// so the blob starts unclaimed; the `claim` hook (which DOES see session_id)
// stamps `sessionId` onto it. So we correlate in two tiers:
//   1. EXACT — a blob already stamped with this turn's session_id. This is what
//      lets two reviews in one directory stop independently.
//   2. FALLBACK — an UNCLAIMED open blob in the same cwd. Covers the window
//      before the claim lands and the degraded case where the claim hook isn't
//      installed (then nothing is ever stamped → this is just the old cwd v1).
// A blob claimed by a DIFFERENT session is never matched, so sessions sharing a
// cwd don't cross-fire.
export function pickLiveSession(sessions, { cwd, sessionId } = {}) {
  const open = sessions.filter((s) => s && s.status === 'open' && s.agentBacked)
  if (sessionId) {
    const exact = open.find((s) => s.sessionId === sessionId)
    if (exact) return exact
  }
  return open.find((s) => s.cwd === cwd && !s.sessionId) || null
}

// The claim hook's target: the open, agent-backed session in this cwd that's
// reviewing `file` — the blob to stamp with the calling agent's session_id.
// Keyed on cwd + the reviewed file path, both of which the PostToolUse payload
// for the review_markdown MCP call carries (cwd + tool_input.path).
export function claimSession(sessions, { cwd, file }) {
  if (!file) return null
  return (
    sessions.find(
      (s) => s && s.status === 'open' && s.agentBacked && s.cwd === cwd && s.file === file,
    ) || null
  )
}

// The PostToolUse hook's signal: which open, agent-backed sessions are reviewing
// the file the agent just edited. Keyed on the absolute file path — more precise
// than cwd, so two reviews in one directory don't cross-fire on an edit.
export function sessionsForEditedFile(sessions, editedFile) {
  if (!editedFile) return []
  return sessions.filter((s) => s && s.status === 'open' && s.agentBacked && s.file === editedFile)
}

// Pull the edited file path out of a PostToolUse payload, across the file-editing
// tools (Edit / Write / MultiEdit use file_path; NotebookEdit uses notebook_path).
// Returns the raw path string (caller resolves to absolute) or null.
export function editedFileFromPayload(payload) {
  const input = payload?.tool_input
  if (!input) return null
  return input.file_path || input.notebook_path || null
}

// Idempotently add a hook command to a settings object, returning a NEW object
// (never mutating the input) plus whether anything changed. Presence is detected
// by `marker` — a stable substring of the command (the absolute path differs per
// machine, so we can't compare the whole command).
export function upsertHook(settings, { event, command, marker, matcher }) {
  const probe = marker || command
  const next = { ...settings, hooks: { ...(settings?.hooks || {}) } }
  const groups = Array.isArray(next.hooks[event]) ? next.hooks[event].slice() : []
  const present = groups.some((g) =>
    (g.hooks || []).some((h) => typeof h.command === 'string' && h.command.includes(probe)),
  )
  if (present) {
    next.hooks[event] = groups
    return { settings: next, added: false }
  }
  const group = { ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command }] }
  next.hooks[event] = [...groups, group]
  return { settings: next, added: true }
}
