import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  clearHistory,
  historyDirFor,
  listSnapshots,
  readSnapshot,
  revertChangeSet,
  snapshotDoc,
} from '../lib/history.js'

const doc = (...blocks) => blocks.join('\n\n')

async function fixture(content, notes = '') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gloss-hist-'))
  const md = path.join(dir, 'doc.md')
  await fs.writeFile(md, content)
  await fs.writeFile(
    path.join(dir, 'doc.comments.json'),
    JSON.stringify({ version: 1, comments: [], notes }),
  )
  return { dir, md }
}

test('snapshotDoc captures content + notes; listSnapshots orders newest first', async () => {
  const { dir, md } = await fixture(doc('a', 'b'), 'my notes')
  let t = 1000
  const s1 = await snapshotDoc(md, 'session-open', { now: () => t })
  await fs.writeFile(md, doc('a', 'B2'))
  t = 2000
  const s2 = await snapshotDoc(md, 'agent-edit', { now: () => t })

  const list = await listSnapshots(md)
  assert.deepEqual(list.map((s) => s.id), [s2.id, s1.id])
  assert.deepEqual(list.map((s) => s.reason), ['agent-edit', 'session-open'])

  const first = await readSnapshot(md, s1.id)
  assert.equal(first.content, doc('a', 'b'))
  assert.equal(first.notes, 'my notes')
  await fs.rm(dir, { recursive: true, force: true })
})

test('snapshotDoc dedupes byte-identical content', async () => {
  const { dir, md } = await fixture('same text')
  const s1 = await snapshotDoc(md, 'session-open', { now: () => 1000 })
  const s2 = await snapshotDoc(md, 'agent-edit', { now: () => 2000 })
  assert.equal(s2.skipped, true)
  assert.equal(s2.id, s1.id)
  assert.equal((await listSnapshots(md)).length, 1)
  await fs.rm(dir, { recursive: true, force: true })
})

test('same-millisecond snapshots nudge forward instead of colliding', async () => {
  const { dir, md } = await fixture('v1')
  await snapshotDoc(md, 'agent-edit', { now: () => 5000 })
  await fs.writeFile(md, 'v2')
  const s2 = await snapshotDoc(md, 'agent-edit', { now: () => 5000 })
  assert.equal(s2.id, '5001-agent-edit')
  assert.equal((await listSnapshots(md)).length, 2)
  await fs.rm(dir, { recursive: true, force: true })
})

test('readSnapshot rejects traversal-shaped ids', async () => {
  const { dir, md } = await fixture('x')
  assert.equal(await readSnapshot(md, '../../etc/passwd'), null)
  await fs.rm(dir, { recursive: true, force: true })
})

test('revertChangeSet reverts one change and leaves later edits alone', async () => {
  const { dir, md } = await fixture(doc('a', 'OLD', 'c'))
  const s0 = await snapshotDoc(md, 'session-open', { now: () => 1000 })
  await fs.writeFile(md, doc('a', 'NEW', 'c'))
  const s1 = await snapshotDoc(md, 'agent-edit', { now: () => 2000 })
  await fs.writeFile(md, doc('a', 'NEW', 'c-later')) // a later edit elsewhere

  const r = await revertChangeSet(md, s0.id, s1.id)
  assert.equal(r.applied, 1)
  assert.equal(r.skipped, 0)
  assert.equal(r.fullRestore, false) // c-later survives, so not identical to S0
  assert.equal(await fs.readFile(md, 'utf8'), doc('a', 'OLD', 'c-later'))
  // The revert itself was snapshotted.
  assert.equal((await listSnapshots(md))[0].reason, 'revert')
  await fs.rm(dir, { recursive: true, force: true })
})

test('a full revert back to a snapshot restores its notes (#9); partial does not', async () => {
  const { dir, md } = await fixture(doc('a', 'OLD'), 'original notes')
  const s0 = await snapshotDoc(md, 'session-open', { now: () => 1000 })
  await fs.writeFile(md, doc('a', 'NEW'))
  const cp = path.join(dir, 'doc.comments.json')
  await fs.writeFile(cp, JSON.stringify({ version: 1, comments: [], notes: 'newer notes' }))
  const s1 = await snapshotDoc(md, 'agent-edit', { now: () => 2000 })

  const r = await revertChangeSet(md, s0.id, s1.id)
  assert.equal(r.fullRestore, true)
  assert.equal(await fs.readFile(md, 'utf8'), doc('a', 'OLD'))
  const sidecar = JSON.parse(await fs.readFile(cp, 'utf8'))
  assert.equal(sidecar.notes, 'original notes')
  await fs.rm(dir, { recursive: true, force: true })
})

test('revertChangeSet reports skipped hunks and writes nothing when none apply', async () => {
  const { dir, md } = await fixture(doc('a', 'OLD'))
  const s0 = await snapshotDoc(md, 'session-open', { now: () => 1000 })
  await fs.writeFile(md, doc('a', 'NEW'))
  const s1 = await snapshotDoc(md, 'agent-edit', { now: () => 2000 })
  await fs.writeFile(md, doc('a', 'NEWER-STILL')) // footprint gone

  const before = await fs.readFile(md, 'utf8')
  const r = await revertChangeSet(md, s0.id, s1.id)
  assert.equal(r.applied, 0)
  assert.equal(r.skipped, 1)
  assert.equal(await fs.readFile(md, 'utf8'), before)
  await fs.rm(dir, { recursive: true, force: true })
})

test('reverting a reversion collapses the revert record — the log never grows on toggles', async () => {
  const { dir, md } = await fixture(doc('a', 'OLD'))
  const s0 = await snapshotDoc(md, 'session-open', { now: () => 1000 })
  await fs.writeFile(md, doc('a', 'NEW'))
  const s1 = await snapshotDoc(md, 'agent-edit', { now: () => 2000 })

  // Revert the agent edit → a revert record is appended (agent-edit survives).
  const r1 = await revertChangeSet(md, s0.id, s1.id)
  assert.equal(r1.collapsed, undefined)
  let list = await listSnapshots(md)
  assert.deepEqual(list.map((s) => s.reason), ['revert', 'agent-edit', 'session-open'])

  // Revert the reversion → back to NEW, and the revert record disappears.
  const r2 = await revertChangeSet(md, s1.id, list[0].id)
  assert.equal(r2.collapsed, true)
  assert.equal(await fs.readFile(md, 'utf8'), doc('a', 'NEW'))
  list = await listSnapshots(md)
  assert.deepEqual(list.map((s) => s.reason), ['agent-edit', 'session-open'])

  // Toggle again: the log oscillates between 2 and 3 entries, never grows.
  await revertChangeSet(md, s0.id, s1.id)
  assert.equal((await listSnapshots(md)).length, 3)
  await fs.rm(dir, { recursive: true, force: true })
})

test('clearHistory removes the store and empty .gloss husks', async () => {
  const { dir, md } = await fixture('x')
  await snapshotDoc(md, 'session-open', { now: () => 1000 })
  assert.equal((await listSnapshots(md)).length, 1)
  await clearHistory(md)
  assert.deepEqual(await listSnapshots(md), [])
  await assert.rejects(fs.access(path.join(dir, '.gloss'))) // fully cleaned
  assert.ok(historyDirFor(md).includes(path.join('.gloss', 'history', 'doc.md')))
  await fs.rm(dir, { recursive: true, force: true })
})
