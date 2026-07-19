import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs/promises'
import path from 'node:path'

// Resolve the sibling comments file for a given markdown path:
//   /docs/notes.md  ->  /docs/notes.comments.json
// This naming is the contract LLMs rely on to find feedback.
function commentsPathFor(mdPath) {
  if (/\.md$/i.test(mdPath)) return mdPath.replace(/\.md$/i, '.comments.json')
  return mdPath + '.comments.json'
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', (c) => (data += c))
    req.on('end', () => resolve(data))
    req.on('error', reject)
  })
}

function json(res, status, obj) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(obj))
}

// The folder gloss was launched on. The CLI sets GLOSS_ROOT; default
// to CWD so `vite` alone still works. All file access is constrained to here.
const ROOT = path.resolve(process.env.GLOSS_ROOT || process.cwd())

// Reject paths that escape ROOT (e.g. ../../etc/passwd).
function safe(p) {
  const abs = path.resolve(p)
  if (abs !== ROOT && !abs.startsWith(ROOT + path.sep)) {
    throw new Error('path is outside the served folder')
  }
  return abs
}

const IGNORE = new Set(['node_modules', '.git', '.svn', 'dist', '.next'])

// Recursively collect .md files under dir, with a count of existing comments.
async function listMarkdown(dir, root, out = []) {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  for (const e of entries) {
    if (e.name.startsWith('.') && e.isDirectory()) continue
    if (IGNORE.has(e.name)) continue
    const full = path.join(dir, e.name)
    if (e.isDirectory()) {
      await listMarkdown(full, root, out)
    } else if (/\.md$/i.test(e.name)) {
      let comments = 0
      try {
        const data = JSON.parse(await fs.readFile(commentsPathFor(full), 'utf8'))
        comments = (data.comments || []).filter((c) => !c.resolved).length
      } catch {
        /* no comments file */
      }
      out.push({ path: full, rel: path.relative(root, full), comments })
    }
  }
  return out
}

// Local file-system API exposed only to the dev server (single-user, localhost).
function glossApi() {
  // Liveness tracking for tab-close detection (blocking-review mode only). Each
  // open browser tab holds a /api/alive SSE connection; when the last one drops
  // and doesn't reconnect within a grace window, we drop the same sentinel the
  // Done button does, so the waiting review (MCP tool or `gloss review`) completes.
  const REVIEW_MODE = !!process.env.GLOSS_REVIEW
  // Where to drop the "done" signal the review loop waits on. Session-scoped
  // (under ~/.gloss/sessions), set by lib/review.js. Absent in browse mode.
  const DONE_FILE = process.env.GLOSS_SESSION_DONE || null
  // Only agent-backed (MCP) sessions expose "send now"; CLI/browse do not.
  const AGENT_BACKED = !!process.env.GLOSS_AGENT
  // Monotonic edit counter the PostToolUse hook bumps when the agent edits the
  // reviewed file; the client polls it to know when to stage a reload.
  const EDITS_FILE = process.env.GLOSS_SESSION_EDITS || null
  const GRACE_MS = 2500

  return {
    name: 'gloss-api',
    configureServer(server) {
      let aliveCount = 0
      let shutdownTimer = null
      let closing = false

      // When the server itself tears down (e.g. after "Done"), it drops the SSE
      // connections too — don't mistake that for a tab close and re-arm a
      // sentinel write that could bleed into the next review.
      server.httpServer?.once('close', () => {
        closing = true
        if (shutdownTimer) clearTimeout(shutdownTimer)
      })

      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url, 'http://localhost')
        if (!url.pathname.startsWith('/api/')) return next()

        if (url.pathname === '/api/alive') {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          })
          res.write(': connected\n\n')
          aliveCount++
          if (shutdownTimer) {
            clearTimeout(shutdownTimer)
            shutdownTimer = null
          }
          req.on('close', () => {
            aliveCount = Math.max(0, aliveCount - 1)
            if (aliveCount === 0 && REVIEW_MODE && DONE_FILE && !closing) {
              shutdownTimer = setTimeout(() => {
                if (aliveCount === 0 && !closing) {
                  fs.writeFile(DONE_FILE, '', 'utf8').catch(() => {})
                }
              }, GRACE_MS)
            }
          })
          return // keep the response open
        }

        const rawPath = url.searchParams.get('path')
        try {
          if (url.pathname === '/api/list' && req.method === 'GET') {
            const files = await listMarkdown(ROOT, ROOT)
            files.sort((a, b) => a.rel.localeCompare(b.rel))
            return json(res, 200, { root: ROOT, files })
          }

          if (url.pathname === '/api/session' && req.method === 'GET') {
            return json(res, 200, { agentBacked: AGENT_BACKED })
          }

          if (url.pathname === '/api/agents' && req.method === 'GET') {
            const { loadAgents, findProjectRoot } = await import('./lib/agents.js')
            const projectRoot = await findProjectRoot(ROOT)
            const agents = await loadAgents(projectRoot).catch(() => [])
            return json(res, 200, { agents })
          }

          if (url.pathname === '/api/edits' && req.method === 'GET') {
            let rev = 0
            if (EDITS_FILE) {
              try {
                rev = parseInt(await fs.readFile(EDITS_FILE, 'utf8'), 10) || 0
              } catch {
                /* no edits yet → 0 */
              }
            }
            return json(res, 200, { rev })
          }

          const filePath = rawPath ? safe(rawPath) : null

          if (url.pathname === '/api/file' && req.method === 'GET') {
            if (!filePath) return json(res, 400, { error: 'missing ?path' })
            const content = await fs.readFile(filePath, 'utf8')
            return json(res, 200, { path: filePath, content })
          }

          // ---- version history (#4): session-scoped snapshots + revert ----
          if (url.pathname === '/api/history' && req.method === 'GET') {
            if (!filePath) return json(res, 400, { error: 'missing ?path' })
            const { listSnapshots } = await import('./lib/history.js')
            return json(res, 200, { snapshots: await listSnapshots(filePath) })
          }

          if (url.pathname === '/api/snapshot' && req.method === 'GET') {
            if (!filePath) return json(res, 400, { error: 'missing ?path' })
            const id = url.searchParams.get('id') || ''
            const { readSnapshot } = await import('./lib/history.js')
            const snap = await readSnapshot(filePath, id)
            if (!snap) return json(res, 404, { error: 'unknown snapshot' })
            return json(res, 200, snap)
          }

          if (url.pathname === '/api/revert' && req.method === 'POST') {
            if (!filePath) return json(res, 400, { error: 'missing ?path' })
            const body = JSON.parse(await readBody(req))
            const { revertChangeSet } = await import('./lib/history.js')
            const result = await revertChangeSet(filePath, body.fromId, body.toId)
            // Reverting edits the file — bump the edits counter so every open
            // tab stages the reload through the normal pipeline.
            if (result.applied && EDITS_FILE) {
              let rev = 0
              try {
                rev = parseInt(await fs.readFile(EDITS_FILE, 'utf8'), 10) || 0
              } catch {
                /* no edits yet */
              }
              await fs.writeFile(EDITS_FILE, String(rev + 1), 'utf8').catch(() => {})
            }
            return json(res, 200, result)
          }

          // Apply an accepted suggestion to the source .md. The quote/context
          // matching is the same never-guess logic re-anchoring uses; a span
          // that can't be located verbatim errors rather than guessing. The
          // pre-apply state is snapshotted so the accept is revertable through
          // the normal history/changes flow.
          if (url.pathname === '/api/apply' && req.method === 'POST') {
            if (!filePath) return json(res, 400, { error: 'missing ?path' })
            const { comment } = JSON.parse(await readBody(req))
            const { applySuggestionToText } = await import('./src/reanchor.js')
            const original = await fs.readFile(filePath, 'utf8')
            const result = applySuggestionToText(original, comment || {})
            if (result.error) return json(res, 409, { error: result.error })
            const { snapshotDoc } = await import('./lib/history.js')
            await snapshotDoc(filePath, 'pre-accept').catch(() => {})
            const tmp = `${filePath}.tmp`
            await fs.writeFile(tmp, result.text, 'utf8')
            await fs.rename(tmp, filePath)
            await snapshotDoc(filePath, 'accept').catch(() => {})
            // Bump the edits counter so any other open tab stages the reload
            // through the normal pipeline (same as /api/revert).
            if (EDITS_FILE) {
              let rev = 0
              try {
                rev = parseInt(await fs.readFile(EDITS_FILE, 'utf8'), 10) || 0
              } catch {
                /* no edits yet */
              }
              await fs.writeFile(EDITS_FILE, String(rev + 1), 'utf8').catch(() => {})
            }
            return json(res, 200, { ok: true, content: result.text })
          }

          if (url.pathname === '/api/comments' && req.method === 'GET') {
            const cp = commentsPathFor(filePath)
            let data = { version: 1, file: path.basename(filePath), comments: [] }
            try {
              data = JSON.parse(await fs.readFile(cp, 'utf8'))
            } catch {
              /* no comments file yet — return empty scaffold */
            }
            return json(res, 200, data)
          }

          if (url.pathname === '/api/comments' && req.method === 'POST') {
            const cp = commentsPathFor(filePath)
            const body = JSON.parse(await readBody(req))
            await fs.writeFile(cp, JSON.stringify(body, null, 2) + '\n', 'utf8')
            return json(res, 200, { ok: true, commentsPath: cp })
          }

          // Spin-down signal for the review loop: the user clicked "Done".
          // Drop the session-scoped done file the loop polls for. No-op in
          // browse mode (no DONE_FILE), where nothing is waiting.
          if (url.pathname === '/api/done' && req.method === 'POST') {
            if (DONE_FILE) await fs.writeFile(DONE_FILE, '', 'utf8')
            return json(res, 200, { ok: true })
          }

          return next()
        } catch (e) {
          return json(res, 500, { error: String(e?.message || e) })
        }
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), glossApi()],
  server: { port: 5173, strictPort: false },
})
