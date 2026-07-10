// Session-scoped version history (#4).
//
// While an agent-backed review runs, every agent edit is snapshotted into
// `<docdir>/.gloss/history/<docname>/` — one JSON per snapshot holding the
// full content + the notes at that moment (#9). Consecutive snapshots define
// revertable change-sets (block-level diffs, see src/diff.js). History exists
// to serve revert DURING the session, so it's cleared when the session ends.
// This module must stay LIGHT: the per-edit hook imports it, so no vite, no
// heavy transitive deps — fs, path, and the pure diff engine only.
import fs from 'node:fs/promises'
import path from 'node:path'
import { invertChange } from '../src/diff.js'

// Source of truth for the sidecar path (review.js re-exports it): defined here
// so hook-time code can use it without pulling in review.js's vite import.
export function commentsPathFor(p) {
  return /\.md$/i.test(p) ? p.replace(/\.md$/i, '.comments.json') : p + '.comments.json'
}

export function historyDirFor(file) {
  const abs = path.resolve(file)
  return path.join(path.dirname(abs), '.gloss', 'history', path.basename(abs))
}

async function readJson(p, fallback = null) {
  try {
    return JSON.parse(await fs.readFile(p, 'utf8'))
  } catch {
    return fallback
  }
}

async function writeAtomic(p, data) {
  const tmp = `${p}.tmp`
  await fs.writeFile(tmp, data, 'utf8')
  await fs.rename(tmp, p)
}

// Snapshots sorted newest first: [{ id, ts, reason }]
export async function listSnapshots(file) {
  const dir = historyDirFor(file)
  let names
  try {
    names = await fs.readdir(dir)
  } catch {
    return []
  }
  return names
    .filter((n) => n.endsWith('.json') && !n.endsWith('.tmp'))
    .map((n) => {
      const id = n.slice(0, -'.json'.length)
      const [ms, ...rest] = id.split('-')
      return { id, ts: Number(ms), reason: rest.join('-') }
    })
    .filter((s) => Number.isFinite(s.ts))
    .sort((a, b) => b.ts - a.ts || b.id.localeCompare(a.id))
}

export async function readSnapshot(file, id) {
  if (!/^[\w.-]+$/.test(id)) return null // ids are filenames — never let one traverse
  return readJson(path.join(historyDirFor(file), `${id}.json`))
}

// Capture the doc's current content + notes. Byte-identical content to the
// newest snapshot is skipped (idempotent — safe to call on every hook fire).
export async function snapshotDoc(file, reason, { now = Date.now } = {}) {
  const abs = path.resolve(file)
  const content = await fs.readFile(abs, 'utf8')

  const newest = (await listSnapshots(abs))[0]
  if (newest) {
    const prev = await readSnapshot(abs, newest.id)
    if (prev && prev.content === content) return { id: newest.id, skipped: true }
  }

  const sidecar = await readJson(commentsPathFor(abs), {})
  const dir = historyDirFor(abs)
  await fs.mkdir(dir, { recursive: true })
  let ts = now()
  let id = `${ts}-${reason}`
  // Same-millisecond collision (burst of edits): nudge forward, keep order.
  while (
    await fs
      .access(path.join(dir, `${id}.json`))
      .then(() => true)
      .catch(() => false)
  ) {
    ts += 1
    id = `${ts}-${reason}`
  }
  const record = { ts, reason, content, notes: sidecar.notes || '' }
  await writeAtomic(path.join(dir, `${id}.json`), JSON.stringify(record, null, 2) + '\n')
  return { id, skipped: false }
}

// Retention is session lifetime: remove the doc's history when its review
// ends. Best-effort removal of the now-empty .gloss/history and .gloss dirs
// so we never leave husks in the user's project.
export async function clearHistory(file) {
  const dir = historyDirFor(file)
  await fs.rm(dir, { recursive: true, force: true })
  for (let p = path.dirname(dir); path.basename(p) === 'history' || path.basename(p) === '.gloss'; p = path.dirname(p)) {
    try {
      await fs.rmdir(p) // fails (and stops) unless empty — exactly what we want
    } catch {
      break
    }
  }
}

// Selectively revert the change-set (fromId → toId): inverse-apply its hunks
// onto the CURRENT document. Hunks whose region was edited since are skipped
// (see invertChange). When the result lands exactly back on the `from`
// snapshot, the notes from that snapshot are restored too (#9) — a partial
// revert leaves the live notes alone. The post-revert state is snapshotted so
// the revert itself is revertable.
export async function revertChangeSet(file, fromId, toId) {
  const abs = path.resolve(file)
  const from = await readSnapshot(abs, fromId)
  const to = await readSnapshot(abs, toId)
  if (!from || !to) return { error: 'unknown snapshot', applied: 0, skipped: 0 }

  const current = await fs.readFile(abs, 'utf8')
  const { content, applied, skipped } = invertChange(from.content, to.content, current)
  if (!applied) return { applied, skipped }

  // Block splitting normalizes the trailing newline away — put it back so a
  // clean full revert is byte-identical to the snapshot it restores.
  const finalContent = current.endsWith('\n') ? content + '\n' : content
  await writeAtomic(abs, finalContent)

  const fullRestore = finalContent.trimEnd() === from.content.trimEnd()
  if (fullRestore) {
    const cp = commentsPathFor(abs)
    const sidecar = await readJson(cp, { version: 1, comments: [], notes: '' })
    sidecar.notes = from.notes || ''
    await writeAtomic(cp, JSON.stringify(sidecar, null, 2) + '\n')
  }

  // Reverting a reversion cancels it: when this revert cleanly lands back on
  // its change-set's `from` state and the `to` snapshot is itself the newest
  // *revert* record, delete that record instead of appending another — the
  // log collapses to the original state rather than growing on every toggle.
  // Real agent-edit snapshots are never deleted, so re-reverting stays
  // possible.
  const newest = (await listSnapshots(abs))[0]
  if (fullRestore && to.reason === 'revert' && newest && newest.id === toId) {
    await fs.rm(path.join(historyDirFor(abs), `${toId}.json`), { force: true })
    return { applied, skipped, fullRestore, collapsed: true }
  }

  const snap = await snapshotDoc(abs, 'revert')
  return { applied, skipped, fullRestore, snapshotId: snap.id }
}
