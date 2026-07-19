async function request(url, opts) {
  const res = await fetch(url, opts)
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}))
    throw new Error(detail.error || res.statusText)
  }
  return res.json()
}

const q = (p) => encodeURIComponent(p)

export const fetchFile = (p) => request(`/api/file?path=${q(p)}`)

export const fetchComments = (p) => request(`/api/comments?path=${q(p)}`)

export const saveComments = (p, data) =>
  request(`/api/comments?path=${q(p)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })

export const markDone = (p) => request(`/api/done?path=${q(p)}`, { method: 'POST' })

export const fetchList = () => request('/api/list')

export const fetchSession = () => request('/api/session')

// Monotonic edit counter bumped by the PostToolUse hook each time the agent
// edits the file under review. A bump is the deterministic "stage a reload"
// signal; the client falls back to periodic content polling if it never moves.
export const fetchEdits = () => request('/api/edits')

export const fetchAgents = () => request('/api/agents')

// Accept a suggestion: splice its proposal into the source .md server-side.
// Returns { content } — the new file text — so the caller can apply it locally.
export const postApply = (p, comment) =>
  request(`/api/apply?path=${q(p)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ comment }),
  })

// Version history (#4): session-scoped snapshots + selective revert.
export const fetchHistory = (p) => request(`/api/history?path=${q(p)}`)
export const fetchSnapshot = (p, id) => request(`/api/snapshot?path=${q(p)}&id=${q(id)}`)
export const postRevert = (p, fromId, toId) =>
  request(`/api/revert?path=${q(p)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fromId, toId }),
  })
