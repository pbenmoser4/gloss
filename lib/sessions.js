// Reading and closing gloss review sessions — the logic behind `gls list`.
//
// Each open review writes ~/.gloss/sessions/{id}.json. This module reads those
// blobs, decides which are still live vs orphaned, and closes them out. It does
// no terminal I/O (the TUI lives in bin/gloss.js) so the decisions stay unit-
// testable; the sessions dir and the liveness probe are both injectable.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import net from 'node:net'

export const SESSIONS_DIR = path.join(os.homedir(), '.gloss', 'sessions')

export function readSessionBlobs(dir = SESSIONS_DIR) {
  let files
  try {
    files = fs.readdirSync(dir)
  } catch {
    return [] // no sessions dir → nothing open
  }
  const out = []
  for (const f of files) {
    if (!f.endsWith('.json')) continue
    try {
      out.push(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')))
    } catch {
      /* skip an unreadable / half-written blob */
    }
  }
  return out
}

// Is the owning process still around? pid check is authoritative and sync; a
// signal-0 raises ESRCH when the pid is gone, EPERM when it exists but isn't ours.
export function pidAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e.code === 'EPERM'
  }
}

export function portAlive(port) {
  return new Promise((resolve) => {
    if (!port) return resolve(false)
    const s = net.connect(port, '127.0.0.1')
    const done = (v) => {
      try {
        s.destroy()
      } catch {
        /* noop */
      }
      resolve(v)
    }
    s.on('connect', () => done(true))
    s.on('error', () => resolve(false))
    setTimeout(() => done(false), 300)
  })
}

// Liveness for one blob: trust the pid when present (the common case), and fall
// back to a port probe for legacy blobs written before pid was recorded.
export async function defaultIsAlive(s) {
  if (s.pid) return pidAlive(s.pid)
  return portAlive(s.port)
}

// All sessions, annotated with `alive` / `orphan`, newest first.
export async function listSessions(dir = SESSIONS_DIR, { isAlive = defaultIsAlive } = {}) {
  const annotated = []
  for (const s of readSessionBlobs(dir)) {
    const alive = await isAlive(s)
    annotated.push({ ...s, alive, orphan: !alive })
  }
  annotated.sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')))
  return annotated
}

// Close a session. A live review is ended GRACEFULLY by dropping its done
// sentinel — the owning review loop polls for it and tears down cleanly,
// handing its agent a normal mode:"done". A dead orphan has no one to react, so
// we reap its files directly. Expects an annotated session (with `alive`).
export function closeSession(s, dir = SESSIONS_DIR) {
  if (s.alive) {
    fs.writeFileSync(path.join(dir, `${s.id}.done`), '', 'utf8')
    return 'closing'
  }
  for (const ext of ['json', 'done', 'edits']) {
    try {
      fs.rmSync(path.join(dir, `${s.id}.${ext}`), { force: true })
    } catch {
      /* best-effort */
    }
  }
  return 'reaped'
}

// ---- display helpers --------------------------------------------------------

const HOME = os.homedir()

export function collapseHome(p) {
  return p && p.startsWith(HOME) ? '~' + p.slice(HOME.length) : p || ''
}

export function relAge(iso, now = Date.now()) {
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return '—'
  const s = Math.max(0, (now - t) / 1000)
  if (s < 60) return `${Math.floor(s)}s`
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  return `${Math.floor(s / 86400)}d`
}

const pad = (s, n) => (s.length >= n ? s.slice(0, n) : s + ' '.repeat(n - s.length))
const truncLeft = (s, n) => (s.length <= n ? s : '…' + s.slice(s.length - n + 1))

// One list row (no color — the TUI adds the highlight). Lays out:
//   <name>  <status>  <kind>  <age>  <dir>
export function formatRow(s, { width = 76, now = Date.now() } = {}) {
  const name = pad(path.basename(s.file || s.cwd || '?'), 22)
  const status = s.alive ? '●live  ' : '○orphan'
  const kind = s.agentBacked ? 'agent' : 'cli  '
  const age = pad(relAge(s.startedAt, now), 4)
  const fixed = `${name}  ${status}  ${kind}  ${age}  `
  const dir = collapseHome(path.dirname(s.file || s.cwd || ''))
  return fixed + truncLeft(dir, Math.max(0, width - fixed.length))
}
