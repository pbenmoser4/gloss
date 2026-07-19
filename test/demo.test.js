// gls demo playground: reset/ensure lifecycle + seed-anchor integrity.
//
// The lifecycle tests run against a throwaway fake appRoot (with the real
// templates copied in) so they never disturb a developer's live playground.
// The seed tests run against the real templates: every seeded comment must
// keep anchoring into the template text, or `gls demo` would boot with
// orphaned seeds — this is the guard that keeps doc and seeds from drifting
// apart as either evolves.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { playgroundPaths, resetPlayground, ensurePlayground } from '../lib/demo.js'
import { reanchorSuggestion, locateUnique } from '../src/reanchor.js'

const realRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const realPaths = playgroundPaths(realRoot)

async function makeFakeRoot() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gloss-demo-'))
  const dir = path.join(root, 'samples', 'playground')
  await fs.mkdir(dir, { recursive: true })
  await fs.copyFile(realPaths.templateDoc, path.join(dir, 'getting-started.template.md'))
  await fs.copyFile(
    realPaths.templateComments,
    path.join(dir, 'getting-started.comments.template.json'),
  )
  return root
}

test('reset materializes the doc and stamps the sidecar file path', async () => {
  const root = await makeFakeRoot()
  const p = await resetPlayground(root)
  assert.equal(await fs.readFile(p.doc, 'utf8'), await fs.readFile(p.templateDoc, 'utf8'))
  const sidecar = JSON.parse(await fs.readFile(p.comments, 'utf8'))
  assert.equal(sidecar.file, p.doc)
  assert.ok(sidecar.comments.length > 0)
})

test('reset is idempotent — two resets produce identical state', async () => {
  const root = await makeFakeRoot()
  const p = await resetPlayground(root)
  const doc1 = await fs.readFile(p.doc, 'utf8')
  const side1 = await fs.readFile(p.comments, 'utf8')
  await resetPlayground(root)
  assert.equal(await fs.readFile(p.doc, 'utf8'), doc1)
  assert.equal(await fs.readFile(p.comments, 'utf8'), side1)
})

test('ensure preserves an in-progress session; reset wipes it, history included', async () => {
  const root = await makeFakeRoot()
  const p = await resetPlayground(root)

  await fs.writeFile(p.doc, '# mangled\n', 'utf8')
  await fs.writeFile(p.comments, '{"version":1,"comments":[]}', 'utf8')
  await fs.mkdir(p.historyDir, { recursive: true })
  await fs.writeFile(path.join(p.historyDir, 'snap.json'), '{}', 'utf8')

  const ensured = await ensurePlayground(root)
  assert.equal(ensured.created, false)
  assert.equal(await fs.readFile(p.doc, 'utf8'), '# mangled\n')

  await resetPlayground(root)
  assert.equal(await fs.readFile(p.doc, 'utf8'), await fs.readFile(p.templateDoc, 'utf8'))
  await assert.rejects(fs.access(p.historyDir))
})

test('ensure creates from template when the working copy is missing', async () => {
  const root = await makeFakeRoot()
  const ensured = await ensurePlayground(root)
  assert.equal(ensured.created, true)
  assert.equal(await fs.readFile(ensured.doc, 'utf8'), await fs.readFile(ensured.templateDoc, 'utf8'))
})

// ---- seed integrity against the real template -------------------------------

test('every seeded comment anchors into the template text', async () => {
  const text = await fs.readFile(realPaths.templateDoc, 'utf8')
  const seed = JSON.parse(await fs.readFile(realPaths.templateComments, 'utf8'))
  for (const c of seed.comments) {
    if (c.type === 'suggestion') {
      const res = reanchorSuggestion(c, text)
      assert.ok(res.comment, `seed ${c.id} would orphan against the template`)
      assert.equal(res.comment.resolved ?? false, false, `seed ${c.id} reads as already applied`)
    } else {
      assert.ok(locateUnique(text, c.quote), `seed ${c.id}: quote not found uniquely`)
    }
  }
})

test('no seeded span crosses a source line wrap', async () => {
  // Soft wraps render as newline text, so a quote or context that straddles a
  // wrapped source line can never match the flattened document text.
  const text = await fs.readFile(realPaths.templateDoc, 'utf8')
  const seed = JSON.parse(await fs.readFile(realPaths.templateComments, 'utf8'))
  for (const c of seed.comments) {
    const span = (c.context?.before || '') + (c.quote || '') + (c.context?.after || '')
    assert.ok(!span.includes('\n'), `seed ${c.id}: span contains a newline`)
    assert.ok(text.includes(span), `seed ${c.id}: span not found verbatim in template`)
  }
})
