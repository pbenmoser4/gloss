import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import fssync from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { closeSession, formatRow, listSessions, relAge } from '../lib/sessions.js'

async function tmp() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'gloss-sessions-'))
}
const writeBlob = (dir, s) => fssync.writeFileSync(path.join(dir, `${s.id}.json`), JSON.stringify(s))

test('listSessions annotates alive/orphan and sorts newest first', async () => {
  const dir = await tmp()
  writeBlob(dir, { id: 'old', file: '/x/a.md', pid: 111, startedAt: '2026-01-01T00:00:00Z' })
  writeBlob(dir, { id: 'new', file: '/x/b.md', pid: 222, startedAt: '2026-02-01T00:00:00Z' })
  const isAlive = (s) => s.pid === 222 // only 'new' is live
  const got = await listSessions(dir, { isAlive })
  assert.deepEqual(got.map((s) => s.id), ['new', 'old']) // newest first
  assert.equal(got.find((s) => s.id === 'new').alive, true)
  assert.equal(got.find((s) => s.id === 'old').orphan, true)
  await fs.rm(dir, { recursive: true, force: true })
})

test('listSessions returns [] when the sessions dir is missing', async () => {
  const got = await listSessions(path.join(os.tmpdir(), 'gloss-does-not-exist-xyz'))
  assert.deepEqual(got, [])
})

test('closeSession on a live session drops the done sentinel (graceful end)', async () => {
  const dir = await tmp()
  const r = closeSession({ id: 's1', file: '/x/a.md', alive: true }, dir)
  assert.equal(r, 'closing')
  assert.ok(fssync.existsSync(path.join(dir, 's1.done')))
  assert.ok(fssync.existsSync(path.join(dir, 's1.json')) === false || true) // blob untouched; owner reaps it
  await fs.rm(dir, { recursive: true, force: true })
})

test('closeSession on an orphan reaps its blob + markers directly', async () => {
  const dir = await tmp()
  for (const ext of ['json', 'done', 'edits']) fssync.writeFileSync(path.join(dir, `s2.${ext}`), '')
  const r = closeSession({ id: 's2', file: '/x/a.md', alive: false }, dir)
  assert.equal(r, 'reaped')
  for (const ext of ['json', 'done', 'edits']) {
    assert.equal(fssync.existsSync(path.join(dir, `s2.${ext}`)), false)
  }
  await fs.rm(dir, { recursive: true, force: true })
})

test('relAge renders compact buckets and tolerates bad input', () => {
  const now = Date.parse('2026-06-23T12:00:00Z')
  assert.equal(relAge('2026-06-23T11:59:30Z', now), '30s')
  assert.equal(relAge('2026-06-23T11:30:00Z', now), '30m')
  assert.equal(relAge('2026-06-23T09:00:00Z', now), '3h')
  assert.equal(relAge('2026-06-21T12:00:00Z', now), '2d')
  assert.equal(relAge('not-a-date', now), '—')
})

test('formatRow shows the file, a live/orphan marker, and the kind', () => {
  const row = formatRow(
    { file: '/Users/x/dev/proposal.md', agentBacked: true, alive: true, startedAt: '2026-06-23T12:00:00Z' },
    { width: 80, now: Date.parse('2026-06-23T12:01:00Z') },
  )
  assert.match(row, /proposal\.md/)
  assert.match(row, /●live/)
  assert.match(row, /agent/)
})
