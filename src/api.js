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
