import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { addHighlights } from '../lib/review.js'
import { locateUnique } from '../src/reanchor.js'

async function fixture(sidecar) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gloss-hl-'))
  const md = path.join(dir, 'doc.md')
  const cp = path.join(dir, 'doc.comments.json')
  if (sidecar) await fs.writeFile(cp, JSON.stringify(sidecar))
  return { dir, md, cp }
}

test('addHighlights appends items with ids and timestamps', async () => {
  const { dir, md, cp } = await fixture({ version: 1, comments: [], notes: '' })
  const r = await addHighlights(md, [
    { quote: 'changed phrase', note: 'tightened the wording' },
    { quote: 'new section', note: 'added per comment' },
  ])
  assert.equal(r.added, 2)
  assert.equal(r.requested, 2)

  const after = JSON.parse(await fs.readFile(cp, 'utf8'))
  assert.equal(after.highlights.length, 2)
  for (const h of after.highlights) {
    assert.ok(h.id)
    assert.ok(h.createdAt)
  }
  assert.equal(after.highlights[0].quote, 'changed phrase')
  assert.equal(after.highlights[0].note, 'tightened the wording')
  // Existing sidecar keys survive.
  assert.deepEqual(after.comments, [])
  await fs.rm(dir, { recursive: true, force: true })
})

test('addHighlights appends to existing highlights, never replaces', async () => {
  const { dir, md, cp } = await fixture({
    version: 1,
    comments: [],
    highlights: [{ id: 'old', quote: 'earlier', note: '', createdAt: 'T0' }],
  })
  await addHighlights(md, [{ quote: 'later', note: 'n' }])
  const after = JSON.parse(await fs.readFile(cp, 'utf8'))
  assert.deepEqual(after.highlights.map((h) => h.quote), ['earlier', 'later'])
  await fs.rm(dir, { recursive: true, force: true })
})

test('addHighlights skips blank/invalid quotes and reports counts', async () => {
  const { dir, md, cp } = await fixture({ version: 1, comments: [] })
  const r = await addHighlights(md, [{ quote: '   ', note: 'x' }, { note: 'no quote' }, null])
  assert.equal(r.added, 0)
  assert.equal(r.requested, 3)
  // Nothing added → file untouched (no highlights key materialized).
  const after = JSON.parse(await fs.readFile(cp, 'utf8'))
  assert.equal(after.highlights, undefined)
  await fs.rm(dir, { recursive: true, force: true })
})

test('addHighlights works when no sidecar exists yet', async () => {
  const { dir, md, cp } = await fixture(null)
  const r = await addHighlights(md, [{ quote: 'q', note: 'n' }])
  assert.equal(r.added, 1)
  const after = JSON.parse(await fs.readFile(cp, 'utf8'))
  assert.equal(after.highlights.length, 1)
  await fs.rm(dir, { recursive: true, force: true })
})

test('locateUnique finds a unique quote, rejects missing and ambiguous ones', () => {
  const doc = 'alpha beta gamma. beta again.'
  assert.deepEqual(locateUnique(doc, 'gamma'), { start: 11, end: 16 })
  assert.equal(locateUnique(doc, 'delta'), null) // missing
  assert.equal(locateUnique(doc, 'beta'), null) // ambiguous — never guess
  assert.equal(locateUnique(doc, ''), null)
})
