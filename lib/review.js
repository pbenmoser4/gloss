// Shared blocking-review core for gloss.
//
// `reviewMarkdown(file)` spins up the gloss UI scoped to one file, opens it for
// read-only review + commenting, blocks until the human finishes (clicks "Done"
// or closes the tab), then returns the gathered comments + freeform notes and
// tears the UI back down. Both front doors call this:
//   - the MCP server's `review_markdown` tool  (mcp/server.js)
//   - the `gloss review <file>` CLI command     (bin/gloss.js)
import { createServer } from 'vite'
import esbuild from 'esbuild'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import net from 'node:net'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { clearHistory, commentsPathFor, snapshotDoc } from './history.js'
import { foreignSessionFor, intentKeyFor, matchIntent } from './hooks.js'
import { reanchorSuggestion } from '../src/reanchor.js'

// The app (vite project root) lives one level up from this lib/ dir.
const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// Per-session state lives here — never in the reviewed file's folder — so
// concurrent reviews (two files in one dir, or separate Claude sessions) never
// collide on a shared sentinel. The live-edit Stop hook reads these blobs too.
const SESSIONS_DIR = path.join(os.homedir(), '.gloss', 'sessions')

async function writeSession(file, data) {
  const tmp = `${file}.tmp`
  await fs.writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8')
  await fs.rename(tmp, file) // atomic: readers never see a half-written blob
}

// Open `url` in the default browser ourselves rather than via vite's `open`
// option. Vite runs encodeURI() over the URL before launching the browser,
// which re-encodes our percent-encoded ?path= (e.g. %2F -> %252F) and the
// app then sees a double-encoded path that escapes the served folder.
function openInBrowser(url) {
  const platform = process.platform
  const cmd = platform === 'darwin' ? 'open' : platform === 'win32' ? 'cmd' : 'xdg-open'
  const args = platform === 'win32' ? ['/c', 'start', '', url] : [url]
  try {
    spawn(cmd, args, { stdio: 'ignore', detached: true }).unref()
  } catch {
    /* best-effort: the URL is printed by the caller anyway */
  }
}

// After the user finishes, pull focus back to the terminal they launched from so
// the session continues without a manual window switch. macOS only; we map
// $TERM_PROGRAM to the app name AppleScript can `activate`.
const TERMINAL_APPS = {
  Apple_Terminal: 'Terminal',
  iTerm: 'iTerm',
  'iTerm.app': 'iTerm',
  vscode: 'Visual Studio Code',
  Hyper: 'Hyper',
  WezTerm: 'WezTerm',
  ghostty: 'Ghostty',
  Tabby: 'Tabby',
  WarpTerminal: 'Warp',
  rio: 'Rio',
  kitty: 'kitty',
  alacritty: 'Alacritty',
}
function refocusTerminal() {
  if (process.platform !== 'darwin') return
  const app = TERMINAL_APPS[process.env.TERM_PROGRAM]
  if (!app) return
  try {
    spawn('osascript', ['-e', `tell application "${app}" to activate`], {
      stdio: 'ignore',
      detached: true,
    }).unref()
  } catch {
    /* best-effort focus nudge */
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer()
    s.on('error', reject)
    s.listen(0, () => {
      const { port } = s.address()
      s.close(() => resolve(port))
    })
  })
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Defined in history.js (which hook-time code can import cheaply); re-exported
// here so existing consumers keep their import path.
export { commentsPathFor }

// Live sessions, keyed by absolute file path, so the dev server survives across
// tool calls during a live-edit turn loop (the MCP server process is long-lived).
const liveSessions = new Map()

async function readDoc(commentsPath) {
  try {
    return JSON.parse(await fs.readFile(commentsPath, 'utf8'))
  } catch {
    return { version: 1, comments: [], notes: '' }
  }
}

async function patchComment(commentsPath, id, patch) {
  const data = await readDoc(commentsPath)
  data.comments = (data.comments || []).map((c) => (c.id === id ? { ...c, ...patch } : c))
  const tmp = `${commentsPath}.tmp`
  await fs.writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8')
  await fs.rename(tmp, commentsPath)
}

// Mark the given comment ids resolved in `file`'s sibling comments JSON. Atomic
// write; returns how many were actually flipped (unknown or already-resolved ids
// are ignored). Shared by the MCP `resolve_comments` tool and `gls resolve` — the
// channel for an agent to close out batch comments it has addressed, without
// hand-editing the JSON (gloss still owns the file).
export async function resolveComments(file, ids) {
  const commentsPath = commentsPathFor(path.resolve(file))
  const idSet = new Set(ids || [])
  const data = await readDoc(commentsPath)
  let resolved = 0
  data.comments = (data.comments || []).map((c) => {
    if (idSet.has(c.id) && !c.resolved) {
      resolved++
      return { ...c, resolved: true }
    }
    return c
  })
  if (resolved) {
    const tmp = `${commentsPath}.tmp`
    await fs.writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8')
    await fs.rename(tmp, commentsPath)
  }
  return { commentsPath, resolved, requested: idSet.size }
}

// Append agent highlights — "here's what I changed and why" markers — to
// `file`'s sibling comments JSON. Each item is { quote, note }: the literal
// text to highlight (must exist verbatim in the CURRENT document) plus a short
// explanation. Highlights are anchored by quote at render time (no offsets are
// stored), painted distinctly from reader comments, and dismissed by the
// reader. Shared by the MCP `highlight_changes` tool.
export async function addHighlights(file, items) {
  const commentsPath = commentsPathFor(path.resolve(file))
  const data = await readDoc(commentsPath)
  const now = new Date().toISOString()
  const added = (items || [])
    .filter((h) => h && typeof h.quote === 'string' && h.quote.trim())
    .map((h) => ({
      id: randomUUID(),
      quote: h.quote,
      note: typeof h.note === 'string' ? h.note.trim() : '',
      createdAt: now,
    }))
  if (added.length) {
    data.highlights = [...(data.highlights || []), ...added]
    const tmp = `${commentsPath}.tmp`
    await fs.writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8')
    await fs.rename(tmp, commentsPath)
  }
  return { commentsPath, added: added.length, requested: (items || []).length }
}

// A concise, agent-facing description of what a suggestion asks for. Used in the
// mode:"critical" instruction so the agent knows the exact edit to make.
export function describeSuggestion(s) {
  const q = s.quote || ''
  const p = s.proposed || ''
  if (q && p) return `replace the quoted text "${q}" with "${p}"`
  if (q) return `delete the quoted text "${q}"`
  return `insert "${p}" at the point flanked by ...${s.context?.before || ''}⟨here⟩${s.context?.after || ''}...`
}

// Best-effort headless auto-resolve: after the agent has edited the .md, a
// suggestion whose proposal now appears in the file is closed out even if no UI
// is open to run the client re-anchor pass. We match against the RAW markdown
// (the client matches rendered text), so this only ever RESOLVES on a clean
// applied match — it never re-anchors or orphans server-side, leaving anything
// uncertain for the client's rendered-text pass to reconcile precisely.
async function reconcileSuggestions(abs, commentsPath) {
  let src
  try {
    src = await fs.readFile(abs, 'utf8')
  } catch {
    return
  }
  const data = await readDoc(commentsPath)
  let changed = false
  data.comments = (data.comments || []).map((c) => {
    if (c.type !== 'suggestion' || c.resolved) return c
    const res = reanchorSuggestion(c, src)
    if (res.comment && res.comment.resolved) {
      changed = true
      return res.comment
    }
    return c
  })
  if (changed) {
    const tmp = `${commentsPath}.tmp`
    await fs.writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8')
    await fs.rename(tmp, commentsPath)
  }
}

// Queued "send now" criticals, oldest first — the order the dispatch loop hands
// them to the agent. Exported for unit tests.
export const queuedComments = (data) =>
  (data.comments || [])
    .filter((c) => c.status === 'queued')
    .sort((a, b) => (a.queuedAt || a.createdAt || '').localeCompare(b.queuedAt || b.createdAt || ''))

// Read (and delete) the intent file the PreToolUse hook dropped for this file,
// returning the session id to stamp on the new blob, or null. The file is
// removed even when stale/mismatched — an intent is single-use either way.
async function consumeIntent(abs) {
  const intentPath = path.join(SESSIONS_DIR, intentKeyFor(abs))
  let sessionId = null
  try {
    const intent = JSON.parse(await fs.readFile(intentPath, 'utf8'))
    sessionId = matchIntent(intent, { file: abs, now: Date.now() })
  } catch {
    /* no intent — hook not installed or non-agent launch */
  }
  await fs.rm(intentPath, { force: true }).catch(() => {})
  return sessionId
}

function portAlive(port) {
  return new Promise((resolve) => {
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

// Duplicate-review guard: is another PROCESS already running an open review of
// this file? (Re-invocations within this process go through liveSessions and
// never get here.) A blob with a dead port is a crash leftover, not a live
// review — ignored; the Stop hook reaps those.
async function foreignLiveReview(abs) {
  let blobs = []
  try {
    const names = await fs.readdir(SESSIONS_DIR)
    blobs = await Promise.all(
      names
        .filter((f) => f.endsWith('.json') && !f.startsWith('intent-'))
        .map((f) =>
          fs
            .readFile(path.join(SESSIONS_DIR, f), 'utf8')
            .then(JSON.parse)
            .catch(() => null),
        ),
    )
  } catch {
    return null // no sessions dir
  }
  const foreign = foreignSessionFor(blobs.filter(Boolean), { file: abs, pid: process.pid })
  if (!foreign) return null
  return (await portAlive(foreign.port)) ? foreign : null
}

async function startSession(abs, { open, onStart, agentBacked }) {
  const root = path.dirname(abs)
  const id = randomUUID()
  await fs.mkdir(SESSIONS_DIR, { recursive: true })
  const sessionFile = path.join(SESSIONS_DIR, `${id}.json`)
  const doneFile = path.join(SESSIONS_DIR, `${id}.done`)
  const editsFile = path.join(SESSIONS_DIR, `${id}.edits`)

  // Scope the dev server to this file's folder, mark it a blocking review (so a
  // closed tab ends it), and tell the API plugin where the done signal and the
  // PostToolUse edit counter live.
  process.env.GLOSS_ROOT = root
  process.env.GLOSS_REVIEW = '1'
  process.env.GLOSS_SESSION_DONE = doneFile
  process.env.GLOSS_SESSION_EDITS = editsFile
  if (agentBacked) process.env.GLOSS_AGENT = '1'
  else delete process.env.GLOSS_AGENT
  const port = await freePort()

  const server = await createServer({
    configFile: path.join(appRoot, 'vite.config.js'),
    root: appRoot,
    logLevel: 'silent', // keep stdout clean for the MCP channel / --json output
    clearScreen: false,
    server: { port, strictPort: true, open: false },
  })
  await server.listen()

  await writeSession(sessionFile, {
    id,
    status: 'open',
    file: abs,
    cwd: process.cwd(),
    port,
    pid: process.pid, // owning review process — lets `gls list` tell live from orphan
    agentBacked,
    // Claimed at birth when the PreToolUse `intent` hook dropped an intent file
    // just before this call (the MCP server itself can't see the Claude
    // session_id). Falls back to null — then the PostToolUse claim hook stamps
    // it after the first call returns, and until one of those lands the Stop
    // hook correlates by cwd.
    sessionId: await consumeIntent(abs),
    pendingCritical: 0,
    startedAt: new Date().toISOString(),
  })

  // Baseline snapshot (S0) for version history — agent-backed sessions only;
  // the CLI path has no live editor, so there's nothing to revert.
  if (agentBacked) {
    try {
      await snapshotDoc(abs, 'session-open')
    } catch {
      /* history is best-effort — never block a review on it */
    }
  }

  const url = `http://localhost:${port}/?path=${encodeURIComponent(abs)}`
  if (open) openInBrowser(url)
  onStart?.({ url, port })

  return { id, sessionFile, doneFile, editsFile, port, server, agentBacked, working: null }
}

// Tear down every live review — used by the MCP server's shutdown handlers so a
// closing Claude session can never leak an orphan vite server + session blob (a
// future Stop hook would match it by cwd and re-open a review nobody started).
// Best-effort and synchronous-ish: process exit may be imminent.
export async function closeAllSessions() {
  const sessions = [...liveSessions.entries()]
  liveSessions.clear()
  for (const [abs, session] of sessions) {
    try {
      await session.server.close()
    } catch {
      /* already closing */
    }
    for (const f of [session.doneFile, session.sessionFile, session.editsFile]) {
      try {
        await fs.rm(f, { force: true })
      } catch {
        /* best-effort */
      }
    }
    try {
      await clearHistory(abs) // retention is session lifetime
    } catch {
      /* best-effort */
    }
  }
  try {
    await esbuild.stop()
  } catch {
    /* nothing to stop */
  }
}

async function endSession(abs, session, timedOut) {
  liveSessions.delete(abs)
  try {
    await session.server.close()
  } catch {
    /* already closing */
  }
  // vite's dep-optimizer keeps a shared esbuild service warm; it only dies with
  // its parent process, which a long-lived MCP server never does. Reap it here.
  try {
    await esbuild.stop()
  } catch {
    /* nothing to stop */
  }
  await fs.rm(session.doneFile, { force: true })
  await fs.rm(session.sessionFile, { force: true })
  await fs.rm(session.editsFile, { force: true })
  try {
    await clearHistory(abs) // retention is session lifetime — nothing left to revert
  } catch {
    /* best-effort */
  }
  delete process.env.GLOSS_SESSION_DONE
  delete process.env.GLOSS_SESSION_EDITS
  delete process.env.GLOSS_AGENT
  if (!timedOut) refocusTerminal()

  const commentsPath = commentsPathFor(abs)
  // Close out any suggestions the agent already applied before reading the batch.
  await reconcileSuggestions(abs, commentsPath)
  const data = await readDoc(commentsPath)
  const open_ = (data.comments || []).filter((c) => !c.resolved)
  const comments = open_.filter((c) => c.type !== 'suggestion')
  const suggestions = open_
    .filter((c) => c.type === 'suggestion')
    .map((c) => ({
      id: c.id,
      type: 'suggestion',
      quote: c.quote || '',
      proposed: c.proposed || '',
      anchor: c.anchor,
      context: c.context,
      body: c.body || '',
    }))
  return {
    mode: 'done',
    file: abs,
    commentsPath,
    timedOut,
    count: comments.length,
    comments,
    suggestions,
    notes: data.notes || '',
  }
}

// Open `file` for review and block until the next event:
//   - agent-backed session + a "send now" critical queued → returns
//     { mode: 'critical', comment, remaining, notes, instruction } and KEEPS the
//     UI open; the agent edits, then re-invokes with the same path to continue.
//   - the human clicks Done / closes the tab → returns { mode: 'done', comments,
//     notes, ... } and tears the UI down.
// The CLI path (agentBacked: false) never queues criticals, so it just blocks
// until Done — identical to the original single-shot behavior.
export async function reviewMarkdown(
  file,
  { timeoutMs = 0, open = true, pollMs = 500, onStart, agentBacked = false } = {},
) {
  const abs = path.resolve(file)
  await fs.access(abs) // fail fast if the file doesn't exist
  const commentsPath = commentsPathFor(abs)

  let session = liveSessions.get(abs)
  if (!session) {
    // Refuse to open a second review of a file another process is already
    // reviewing — the duplicate would fight over the same sidecar. This is the
    // backstop for a Stop-hook cross-fire telling the wrong session to
    // "continue" a review it never started.
    const foreign = await foreignLiveReview(abs)
    if (foreign) {
      throw new Error(
        `"${path.basename(abs)}" is already under review by another session ` +
          `(http://localhost:${foreign.port}). Do not call review_markdown for this ` +
          `file — the session that opened it will handle it. Nothing to do here.`,
      )
    }
    session = await startSession(abs, { open, onStart, agentBacked })
    liveSessions.set(abs, session)
  } else if (session.working) {
    // Re-invocation means the agent finished the previous critical. Mark it
    // pending-apply: the client resolves it once the user applies the file edit.
    await patchComment(commentsPath, session.working, { status: 'pending-apply' })
    session.working = null
  }

  const startedAt = Date.now()
  for (;;) {
    // Did the human finish the whole review?
    try {
      await fs.access(session.doneFile)
      return await endSession(abs, session, false)
    } catch {
      /* not done yet */
    }

    // Any critical queued for an immediate edit? (agent-backed only)
    if (session.agentBacked) {
      const data = await readDoc(commentsPath)
      const queued = queuedComments(data)
      if (queued.length) {
        const next = queued[0]
        await patchComment(commentsPath, next.id, { status: 'working' })
        session.working = next.id
        const isSuggestion = next.type === 'suggestion'
        const comment = isSuggestion
          ? {
              id: next.id,
              type: 'suggestion',
              quote: next.quote || '',
              proposed: next.proposed || '',
              anchor: next.anchor,
              context: next.context,
              body: next.body || '',
            }
          : {
              id: next.id,
              quote: next.quote,
              body: next.body,
              anchor: next.anchor,
              ...(next.orphaned && { orphaned: true }),
              ...(next.scope && { scope: next.scope }),
              ...(next.workflow && { workflow: next.workflow }),
              ...(next.agentId && { agentId: next.agentId }),
              ...(next.agentSpec && { agentSpec: next.agentSpec }),
            }
        const instruction = isSuggestion
          ? `Apply this suggested edit to ${abs}: ${describeSuggestion(next)}. ` +
            `Treat the reviewer's notes as standing context, but do not modify them. ` +
            `Then call review_markdown again with the same path to continue the live ` +
            `review — the suggestion auto-resolves once the file matches the proposal. ` +
            `Do not end your turn until a call returns mode:"done".`
          : `Apply the edit this comment asks for to ${abs} (treat the reviewer's ` +
            `notes as standing context, but do not modify them), then call ` +
            `review_markdown again with the same path to continue the live review. ` +
            `Do not end your turn until a call returns mode:"done".` +
            (next.scope === 'document'
              ? ` NOTE: this is a "${next.workflow || 'workflow'}" request scoped to ` +
                `the WHOLE document, not a quoted passage — apply it throughout.`
              : next.workflow
                ? ` NOTE: this is a "${next.workflow}" request scoped to the quoted passage.`
                : '') +
            (next.orphaned
              ? ` NOTE: this comment is orphaned — its quoted text no longer appears ` +
                `in the document and its anchor offsets are stale; infer the intent ` +
                `from the quote and body.`
              : '')
        return {
          mode: 'critical',
          file: abs,
          commentsPath,
          comment,
          remaining: queued.length - 1,
          notes: data.notes || '',
          instruction,
        }
      }
    }

    if (timeoutMs && Date.now() - startedAt > timeoutMs) {
      return await endSession(abs, session, true)
    }
    await sleep(pollMs)
  }
}
