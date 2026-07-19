// The `gls demo` playground: a verbose getting-started guide that doubles as a
// manual test bed for gloss features. The pristine state lives in two committed
// templates (samples/playground/*.template.*); the working copies next to them
// are gitignored and materialized on demand. Reset order matters — old state
// (sidecar, history) is deleted before the fresh doc and seeds are written, so
// a reset can never leave seeded comments pointing at stale history.
import fs from 'node:fs/promises'
import path from 'node:path'
import { commentsPathFor, historyDirFor } from './history.js'

export function playgroundPaths(appRoot) {
  const dir = path.join(appRoot, 'samples', 'playground')
  const doc = path.join(dir, 'getting-started.md')
  return {
    dir,
    doc,
    comments: commentsPathFor(doc),
    historyDir: historyDirFor(doc),
    templateDoc: path.join(dir, 'getting-started.template.md'),
    templateComments: path.join(dir, 'getting-started.comments.template.json'),
  }
}

// Restore the pristine playground: drop the comments sidecar, clear version
// history, copy the template doc, then re-seed the sidecar. The seeds anchor by
// quote/context (anchor offsets are 0,0), so the client re-anchors them on
// load; the sidecar's `file` field is absolute and machine-specific, so it's
// stamped here rather than stored in the template.
export async function resetPlayground(appRoot) {
  const p = playgroundPaths(appRoot)
  await fs.rm(p.comments, { force: true })
  await fs.rm(p.historyDir, { recursive: true, force: true })
  await fs.copyFile(p.templateDoc, p.doc)
  const seed = JSON.parse(await fs.readFile(p.templateComments, 'utf8'))
  seed.file = p.doc
  await fs.writeFile(p.comments, JSON.stringify(seed, null, 2) + '\n', 'utf8')
  return p
}

// Materialize the playground if it doesn't exist yet; never clobber existing
// state — relaunching mid-experiment keeps your edits, reset is explicit.
export async function ensurePlayground(appRoot) {
  const p = playgroundPaths(appRoot)
  try {
    await fs.access(p.doc)
    return { ...p, created: false }
  } catch {
    await resetPlayground(appRoot)
    return { ...p, created: true }
  }
}
