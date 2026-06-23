import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { resolveComments } from '../lib/review.js'

async function fixture(comments) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gloss-resolve-'))
  const md = path.join(dir, 'doc.md')
  const cp = path.join(dir, 'doc.comments.json')
  if (comments) await fs.writeFile(cp, JSON.stringify({ version: 1, comments }))
  return { dir, md, cp }
}

test('resolveComments flips matching ids, ignoring unknown and already-resolved', async () => {
  const { dir, md, cp } = await fixture([
    { id: 'a', body: 'x', resolved: false },
    { id: 'b', body: 'y', resolved: true },
    { id: 'c', body: 'z', resolved: false },
  ])
  const r = await resolveComments(md, ['a', 'b', 'zzz'])
  assert.equal(r.resolved, 1) // only 'a' newly resolved
  assert.equal(r.requested, 3)

  const after = JSON.parse(await fs.readFile(cp, 'utf8'))
  assert.equal(after.comments.find((c) => c.id === 'a').resolved, true)
  assert.equal(after.comments.find((c) => c.id === 'c').resolved, false) // untouched
  await fs.rm(dir, { recursive: true, force: true })
})

test('resolveComments preserves unrelated comment fields', async () => {
  const { dir, md, cp } = await fixture([
    { id: 'a', body: 'x', quote: 'q', anchor: { start: 1, end: 2 }, resolved: false },
  ])
  await resolveComments(md, ['a'])
  const c = JSON.parse(await fs.readFile(cp, 'utf8')).comments[0]
  assert.deepEqual(c, { id: 'a', body: 'x', quote: 'q', anchor: { start: 1, end: 2 }, resolved: true })
  await fs.rm(dir, { recursive: true, force: true })
})

test('resolveComments writes nothing and returns 0 when no comments file exists', async () => {
  const { dir, md } = await fixture(null)
  const r = await resolveComments(md, ['nope'])
  assert.equal(r.resolved, 0)
  assert.equal(r.requested, 1)
  await fs.rm(dir, { recursive: true, force: true })
})
