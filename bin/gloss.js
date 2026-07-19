#!/usr/bin/env node
// gloss CLI (command: `gls`, with `gloss` kept as an alias).
//
//   gls [folder] [--port N] [--no-open]        browse & comment on every .md
//   gls demo [--reset] [--no-open]             open the getting-started playground
//   gls review <file.md> [--json] ...          block on a single-file review
//   gls resolve <file.md> <id...> [--json]     mark comments resolved (agent-facing)
//   gls list [--json]                          view / close open review sessions
//   gls setup                                  link + register MCP + install hooks
//   gls hook stop                              (internal) the Stop hook
//   gls hook edit                              (internal) PostToolUse edit signal
//   gls hook claim                             (internal) PostToolUse session_id claim
//
// vite is imported lazily so the fast paths (hook, setup) don't pull it in —
// the hooks run on every agent turn-end / file edit and must stay cheap.
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import net from 'node:net'
import {
  claimSession,
  editedFileFromPayload,
  intentKeyFor,
  pickLiveSession,
  sessionsForEditedFile,
  upsertHook,
} from '../lib/hooks.js'

const SESSIONS_DIR = path.join(os.homedir(), '.gloss', 'sessions')

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)

if (argv[0] === 'review') await runReview(argv.slice(1))
else if (argv[0] === 'demo') await runDemo(argv.slice(1))
else if (argv[0] === 'resolve') await runResolve(argv.slice(1))
else if (argv[0] === 'list') await runList(argv.slice(1))
else if (argv[0] === 'agent') await runAgent(argv.slice(1))
else if (argv[0] === 'hook') await runHook(argv.slice(1))
else if (argv[0] === 'setup') await runSetup()
else await runBrowse(argv)

// ---- gls review <file> ------------------------------------------------------
async function runReview(args) {
  let file = null
  let open = true
  let json = false
  let timeoutMs = 0

  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--json') json = true
    else if (a === '--no-open') open = false
    else if (a === '--timeout') timeoutMs = Number(args[++i])
    else if (a === '-h' || a === '--help') {
      console.log('Usage: gls review <file.md> [--json] [--no-open] [--timeout MS]')
      process.exit(0)
    } else if (!a.startsWith('-')) file = a
  }

  if (!file) {
    console.error('gls review: missing <file.md>')
    console.error('Usage: gls review <file.md> [--json] [--no-open] [--timeout MS]')
    process.exit(2)
  }

  const { reviewMarkdown } = await import('../lib/review.js')
  let result
  try {
    result = await reviewMarkdown(path.resolve(process.cwd(), file), {
      open,
      timeoutMs,
      onStart: ({ url }) => {
        console.error(`\n  gls → ${url}`)
        console.error('  review open — click "Done reviewing" or close the tab when finished…\n')
      },
    })
  } catch (e) {
    console.error('gls review: ' + (e?.message || e))
    process.exit(1)
  }

  if (json) process.stdout.write(JSON.stringify(result, null, 2) + '\n')
  else printSummary(result)
  process.exit(0)
}

function printSummary(r) {
  if (r.timedOut) console.error('Timed out waiting for review.')
  console.log(`\n${r.count} comment${r.count === 1 ? '' : 's'} on ${path.basename(r.file)}`)
  for (const c of r.comments) {
    console.log(`\n  “${truncate(c.quote, 70)}”`)
    console.log(`    → ${c.body}`)
  }
  if (r.notes?.trim()) {
    console.log('\nNotes:')
    console.log(r.notes.replace(/^/gm, '  '))
  }
  console.log(`\nSaved to ${r.commentsPath}\n`)
}

// Function declaration (not a const) so it's hoisted: the top-level await above
// runs the whole review before module evaluation would reach a const on this
// line, and printSummary would hit the temporal dead zone.
function truncate(s, n) {
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}

// ---- gls demo ---------------------------------------------------------------
// Open the getting-started playground: a verbose guided doc that doubles as a
// test bed. State (doc edits, comments, history) persists across runs so an
// experiment survives a relaunch; --reset restores the pristine template and
// seeded comments. See lib/demo.js.
async function runDemo(args) {
  let open = true
  let reset = false
  for (const a of args) {
    if (a === '--reset') reset = true
    else if (a === '--no-open') open = false
    else if (a === '-h' || a === '--help') {
      console.log('Usage: gls demo [--reset] [--no-open]')
      console.log('  --reset   restore the playground to its pristine seeded state first')
      process.exit(0)
    }
  }

  const { ensurePlayground, resetPlayground } = await import('../lib/demo.js')
  const p = reset ? await resetPlayground(appRoot) : await ensurePlayground(appRoot)
  if (reset) console.error('\n  playground reset to its pristine seeded state')
  else if (p.created) console.error('\n  playground created from template')

  const { reviewMarkdown } = await import('../lib/review.js')
  let result
  try {
    result = await reviewMarkdown(p.doc, {
      open,
      onStart: ({ url }) => {
        console.error(`\n  gls → ${url}`)
        console.error('  playground open — click "Done reviewing" or close the tab when finished…')
        console.error('  (start over anytime with: gls demo --reset)\n')
      },
    })
  } catch (e) {
    console.error('gls demo: ' + (e?.message || e))
    process.exit(1)
  }
  printSummary(result)
  process.exit(0)
}

// ---- gls resolve <file> <id...> ---------------------------------------------
// CLI twin of the MCP `resolve_comments` tool: mark addressed comments resolved.
async function runResolve(args) {
  let file = null
  let json = false
  const ids = []
  for (const a of args) {
    if (a === '--json') json = true
    else if (a === '-h' || a === '--help') {
      console.log('Usage: gls resolve <file.md> <id...> [--json]')
      process.exit(0)
    } else if (!a.startsWith('-')) {
      if (!file) file = a
      else ids.push(a)
    }
  }
  if (!file || !ids.length) {
    console.error('gls resolve: usage: gls resolve <file.md> <id...> [--json]')
    process.exit(2)
  }

  const { resolveComments } = await import('../lib/review.js')
  const r = await resolveComments(path.resolve(process.cwd(), file), ids)
  if (json) process.stdout.write(JSON.stringify(r, null, 2) + '\n')
  else
    console.log(
      `Resolved ${r.resolved} of ${r.requested} requested in ${path.basename(r.commentsPath)}`,
    )
  process.exit(0)
}

// ---- gls list ---------------------------------------------------------------
// View every open review session and close them out. Interactive (arrow-driven)
// on a TTY; a plain/JSON dump otherwise so scripts and agents can read it too.
async function runList(args) {
  if (args.includes('-h') || args.includes('--help')) {
    console.log('Usage: gls list [--json]    view / close open gloss review sessions')
    process.exit(0)
  }
  const json = args.includes('--json')
  const { listSessions, closeSession, formatRow } = await import('../lib/sessions.js')
  const sessions = await listSessions()

  if (json) {
    process.stdout.write(JSON.stringify(sessions, null, 2) + '\n')
    process.exit(0)
  }
  if (!process.stdout.isTTY) {
    if (!sessions.length) console.log('No open gloss sessions.')
    else for (const s of sessions) console.log(formatRow(s, { width: 100 }))
    process.exit(0)
  }
  if (!sessions.length) {
    console.log('No open gloss sessions.')
    process.exit(0)
  }
  await interactiveSessions({ listSessions, closeSession, formatRow })
  process.exit(0)
}

// Raw-mode list: ↑/↓ move · x/Enter close · r refresh · q quit. Uses Node's
// built-in keypress events (no deps), the alternate screen buffer (so scrollback
// is preserved), and a hidden cursor — all restored on exit.
async function interactiveSessions({ listSessions, closeSession, formatRow }) {
  const readline = await import('node:readline')
  const out = process.stdout
  const stdin = process.stdin

  let sessions = await listSessions()
  let sel = 0
  let status = ''
  let confirming = null // a live session awaiting y/N

  readline.emitKeypressEvents(stdin)
  if (stdin.isTTY) stdin.setRawMode(true)
  out.write('\x1b[?1049h\x1b[?25l') // enter alt screen, hide cursor
  const cleanup = () => {
    out.write('\x1b[?25h\x1b[?1049l') // restore cursor + screen
    if (stdin.isTTY) stdin.setRawMode(false)
    stdin.pause()
  }

  const render = () => {
    const cols = out.columns || 80
    const lines = ['\x1b[1mgloss sessions\x1b[0m  \x1b[2m↑/↓ move · x close · r refresh · q quit\x1b[0m', '']
    if (!sessions.length) {
      lines.push('  \x1b[2m(no open sessions)\x1b[0m')
    } else {
      sessions.forEach((s, i) => {
        const row = formatRow(s, { width: cols - 4 })
        lines.push(i === sel ? `\x1b[7m> ${row} \x1b[0m` : `  ${row}`)
      })
    }
    lines.push('')
    if (confirming) {
      lines.push(`\x1b[33mClose active review of ${path.basename(confirming.file || '?')}? [y/N]\x1b[0m`)
    } else if (status) {
      lines.push(`\x1b[2m${status}\x1b[0m`)
    }
    out.write('\x1b[2J\x1b[H' + lines.join('\r\n'))
  }

  const refresh = async () => {
    sessions = await listSessions()
    if (sel >= sessions.length) sel = Math.max(0, sessions.length - 1)
  }

  // Optimistically drop a just-closed session so it vanishes immediately; a
  // later refresh (or the owner reaping it) confirms.
  const drop = (id) => {
    sessions = sessions.filter((s) => s.id !== id)
    if (sel >= sessions.length) sel = Math.max(0, sessions.length - 1)
  }

  render()
  await new Promise((resolve) => {
    const onKey = async (_str, key) => {
      if (!key) return
      if (confirming) {
        if (key.name === 'y') {
          const r = closeSession(confirming)
          status = `${r === 'closing' ? 'Closing' : 'Reaped'} ${path.basename(confirming.file || '?')}`
          drop(confirming.id)
        } else {
          status = 'Cancelled'
        }
        confirming = null
        return render()
      }
      const n = key.name
      if (n === 'q' || n === 'escape' || (key.ctrl && n === 'c')) {
        cleanup()
        stdin.off('keypress', onKey)
        return resolve()
      }
      if (n === 'up' || n === 'k') sel = Math.max(0, sel - 1)
      else if (n === 'down' || n === 'j') sel = Math.min(sessions.length - 1, sel + 1)
      else if (n === 'r') {
        await refresh()
        status = 'Refreshed'
      } else if (n === 'x' || n === 'return') {
        const s = sessions[sel]
        if (s && s.alive) {
          confirming = s // live → confirm first
        } else if (s) {
          closeSession(s)
          status = `Reaped ${path.basename(s.file || '?')}`
          drop(s.id)
        }
      } else {
        return
      }
      render()
    }
    stdin.on('keypress', onKey)
  })
}

// ---- gls agent list|add|remove ----------------------------------------------
async function runAgent(args) {
  const sub = args[0]
  if (sub === 'list') await runAgentList(args.slice(1))
  else if (sub === 'add') await runAgentAdd(args.slice(1))
  else if (sub === 'remove') await runAgentRemove(args.slice(1))
  else {
    console.log('Usage:')
    console.log('  gls agent list   [--global|--project|--local]  list available agents')
    console.log('  gls agent add    --id=ID --name=NAME --type=TYPE [--spec=JSON] [--global|--project|--local]')
    console.log('  gls agent remove <id> [--global|--project|--local]')
    process.exit(0)
  }
}

function parseScope(args) {
  if (args.includes('--project')) return 'project'
  if (args.includes('--local')) return 'local'
  return 'global' // default
}

async function runAgentList(args) {
  const json = args.includes('--json')
  const scope = args.includes('--global') ? 'global'
    : args.includes('--project') ? 'project'
    : args.includes('--local') ? 'local'
    : null // null = merged

  const {
    loadAgents,
    loadGlobalRegistry,
    loadProjectRegistry,
    GLOBAL_DIR,
  } = await import('../lib/agents.js')
  const cwd = process.cwd()

  let agents
  if (scope === 'global') agents = await loadGlobalRegistry()
  else if (scope === 'project') agents = await loadProjectRegistry(cwd, false)
  else if (scope === 'local') agents = await loadProjectRegistry(cwd, true)
  else agents = await loadAgents(cwd)

  if (json) {
    process.stdout.write(JSON.stringify(agents, null, 2) + '\n')
    process.exit(0)
  }

  if (!agents.length) {
    console.log('No agents registered.')
    process.exit(0)
  }

  for (const a of agents) {
    const type = a.spec?.type ?? '?'
    const desc = a.description ? `  — ${a.description}` : ''
    console.log(`  ${a.id}  [${type}]  ${a.name}${desc}`)
  }
  process.exit(0)
}

async function runAgentAdd(args) {
  const scope = parseScope(args)
  const flags = {}
  for (let i = 0; i < args.length; i++) {
    const m = args[i].match(/^--([^=]+)=(.*)$/)
    if (m) flags[m[1]] = m[2]
  }
  if (!flags.id || !flags.name || !flags.type) {
    console.error('gls agent add: --id, --name, and --type are required')
    console.error('  gls agent add --id=ID --name=NAME --type=TYPE [--spec=JSON] [--description=DESC] [--global|--project|--local]')
    process.exit(2)
  }

  let spec = { type: flags.type }
  if (flags.spec) {
    try { spec = { ...JSON.parse(flags.spec), type: flags.type } } catch {
      console.error('gls agent add: --spec must be valid JSON')
      process.exit(2)
    }
  }

  const entry = {
    id: flags.id,
    name: flags.name,
    ...(flags.description && { description: flags.description }),
    spec,
  }

  const { loadGlobalRegistry, loadProjectRegistry, writeGlobalRegistry, writeProjectRegistry } =
    await import('../lib/agents.js')
  const cwd = process.cwd()
  const current =
    scope === 'global'
      ? await loadGlobalRegistry()
      : await loadProjectRegistry(cwd, scope === 'local')
  const updated = [...current.filter((a) => a.id !== entry.id), entry]
  if (scope === 'global') await writeGlobalRegistry(updated)
  else await writeProjectRegistry(cwd, updated, scope === 'local')
  console.log(`Registered agent "${entry.id}" in ${scope} registry.`)
  process.exit(0)
}

async function runAgentRemove(args) {
  const scope = parseScope(args)
  const id = args.find((a) => !a.startsWith('-'))
  if (!id) {
    console.error('gls agent remove: missing <id>')
    console.error('  gls agent remove <id> [--global|--project|--local]')
    process.exit(2)
  }

  const { loadGlobalRegistry, loadProjectRegistry, writeGlobalRegistry, writeProjectRegistry } =
    await import('../lib/agents.js')
  const cwd = process.cwd()
  const current =
    scope === 'global'
      ? await loadGlobalRegistry()
      : await loadProjectRegistry(cwd, scope === 'local')
  const updated = current.filter((a) => a.id !== id)
  if (updated.length === current.length) {
    console.error(`gls agent remove: agent "${id}" not found in ${scope} registry`)
    process.exit(1)
  }
  if (scope === 'global') await writeGlobalRegistry(updated)
  else await writeProjectRegistry(cwd, updated, scope === 'local')
  console.log(`Removed agent "${id}" from ${scope} registry.`)
  process.exit(0)
}

// ---- gls hook <stop|edit> ---------------------------------------------------
async function runHook(args) {
  if (args[0] === 'stop') return runStopHook()
  if (args[0] === 'edit') return runEditHook()
  if (args[0] === 'claim') return runClaimHook()
  if (args[0] === 'intent') return runIntentHook()
  process.exit(0)
}

async function readHookPayload() {
  let input = ''
  process.stdin.setEncoding('utf8')
  for await (const chunk of process.stdin) input += chunk
  try {
    return JSON.parse(input)
  } catch {
    return {} // no/garbled payload
  }
}

// Read and parse every session blob in SESSIONS_DIR, skipping unreadable ones.
function readSessions() {
  try {
    return fs
      .readdirSync(SESSIONS_DIR)
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        try {
          return JSON.parse(fs.readFileSync(path.join(SESSIONS_DIR, f), 'utf8'))
        } catch {
          return null
        }
      })
      .filter(Boolean)
  } catch {
    return [] // no sessions dir
  }
}

// Stop hook: if a gloss live review is still open for this cwd, block the stop
// and tell the agent to re-call review_markdown — making the turn loop
// deterministic instead of relying on the model to remember.
async function runStopHook() {
  const data = await readHookPayload()
  // Already nudged once and the agent stopped again → give up, avoid a loop.
  if (data.stop_hook_active) process.exit(0)

  const cwd = data.cwd || process.cwd()
  const live = pickLiveSession(readSessions(), { cwd, sessionId: data.session_id })

  if (live) {
    if (await portAlive(live.port)) {
      process.stdout.write(
        JSON.stringify({
          decision: 'block',
          reason:
            'A gloss live review is still open for this directory. Call the ' +
            'review_markdown tool with the reviewed file path to continue: if it ' +
            'returns mode:"critical", make the edit the comment asks for and re-call ' +
            'review_markdown; repeat until it returns mode:"done".',
        }),
      )
    } else {
      // The server is gone but the blob lingers (a crashed or hard-killed
      // session that never cleaned up). Reap it so it can't keep matching — and
      // re-opening — on every future turn. Self-heals leaks the graceful exit
      // path in the MCP server can't catch (e.g. SIGKILL).
      reapSession(live.id)
    }
  }
  process.exit(0)
}

function reapSession(id) {
  for (const ext of ['json', 'done', 'edits']) {
    try {
      fs.rmSync(path.join(SESSIONS_DIR, `${id}.${ext}`), { force: true })
    } catch {
      /* best-effort cleanup */
    }
  }
}

// PostToolUse (Edit|Write|MultiEdit|NotebookEdit) hook: when the agent edits the
// file under review, bump that session's edit counter so gloss stages a deferred
// reload + re-anchor on its next poll — the deterministic edit signal, instead of
// gloss blind-polling the file's bytes. Never blocks; just records and exits.
async function runEditHook() {
  const data = await readHookPayload()
  const raw = editedFileFromPayload(data)
  if (raw) {
    const cwd = data.cwd || process.cwd()
    const editedFile = path.resolve(cwd, raw)
    const sessions = sessionsForEditedFile(readSessions(), editedFile)
    if (sessions.length) {
      // Version history: capture the post-edit state as a change-set boundary.
      // Lazy import keeps the no-match hook path (every non-gloss edit) cheap;
      // history.js itself is vite-free.
      try {
        const { snapshotDoc } = await import('../lib/history.js')
        await snapshotDoc(editedFile, 'agent-edit')
      } catch {
        /* best-effort — the edit signal below must still fire */
      }
    }
    for (const s of sessions) {
      bumpEdits(s.id)
    }
  }
  process.exit(0)
}

// PreToolUse (mcp__gloss__review_markdown) hook: drop an intent file BEFORE the
// blocking review call starts, carrying this turn's session_id and the file
// path. The MCP server reads it when creating the session blob, so the blob is
// claimed from birth — closing the whole-review window during which the
// PostToolUse claim below can't have fired yet and the Stop hook's cwd fallback
// could cross-fire on an unrelated Claude session in the same directory.
async function runIntentHook() {
  const data = await readHookPayload()
  const raw = data?.tool_input?.path
  const sessionId = data.session_id
  if (raw && sessionId) {
    const cwd = data.cwd || process.cwd()
    const file = path.resolve(cwd, raw)
    try {
      fs.mkdirSync(SESSIONS_DIR, { recursive: true })
      fs.writeFileSync(
        path.join(SESSIONS_DIR, intentKeyFor(file)),
        JSON.stringify({ sessionId, file, cwd, ts: Date.now() }) + '\n',
        'utf8',
      )
    } catch {
      /* best-effort — the PostToolUse claim still covers the degraded path */
    }
  }
  process.exit(0)
}

// PostToolUse (mcp__gloss__review_markdown) hook: a stdio MCP server can't learn
// its own Claude session_id, so the session blob it wrote is "unclaimed". This
// hook fires after each review_markdown call WITH the session_id and the file
// path argument, so it stamps session_id onto the matching blob — giving the Stop
// hook an exact, cwd-collision-proof key. Never blocks.
async function runClaimHook() {
  const data = await readHookPayload()
  const raw = data?.tool_input?.path
  const sessionId = data.session_id
  if (raw && sessionId) {
    const cwd = data.cwd || process.cwd()
    const file = path.resolve(cwd, raw)
    const target = claimSession(readSessions(), { cwd, file })
    if (target && target.sessionId !== sessionId) stampSessionId(target.id, sessionId)
  }
  process.exit(0)
}

// Write session_id into ~/.gloss/sessions/{id}.json. Guard against resurrecting a
// blob the review loop deleted (session ended) between our read and write; even
// if one slips through, the Stop hook's portAlive check makes a stale blob inert.
function stampSessionId(id, sessionId) {
  const blobPath = path.join(SESSIONS_DIR, `${id}.json`)
  try {
    const s = JSON.parse(fs.readFileSync(blobPath, 'utf8'))
    s.sessionId = sessionId
    if (!fs.existsSync(blobPath)) return // ended after our read → don't recreate it
    const tmp = `${blobPath}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(s, null, 2) + '\n', 'utf8')
    fs.renameSync(tmp, blobPath)
  } catch {
    /* blob gone or unreadable → nothing to claim */
  }
}

// Increment the monotonic counter in ~/.gloss/sessions/{id}.edits (the hook is
// its only writer; the dev server only reads it via /api/edits).
function bumpEdits(id) {
  const marker = path.join(SESSIONS_DIR, `${id}.edits`)
  let n = 0
  try {
    n = parseInt(fs.readFileSync(marker, 'utf8'), 10) || 0
  } catch {
    /* no marker yet → start at 0 */
  }
  try {
    fs.writeFileSync(marker, String(n + 1), 'utf8')
  } catch {
    /* best-effort: gloss falls back to periodic polling */
  }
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

// ---- gls setup --------------------------------------------------------------
async function runSetup() {
  const { execSync } = await import('node:child_process')
  const run = (cmd) => execSync(cmd, { cwd: appRoot, stdio: 'pipe' })
  const changes = []
  const warn = []

  // 1. link `gls` onto PATH
  try {
    run('npm link')
    changes.push('linked `gls` onto PATH (npm link)')
  } catch (e) {
    warn.push('npm link failed: ' + (e.stderr?.toString().trim() || e.message))
  }

  // 2. register the MCP server (user scope)
  const serverPath = path.join(appRoot, 'mcp', 'server.js')
  try {
    run(`claude mcp add --scope user gloss -- node ${JSON.stringify(serverPath)}`)
    changes.push('registered the gloss MCP server (claude mcp add, user scope)')
  } catch (e) {
    const msg = (e.stderr?.toString() || e.message || '').toLowerCase()
    if (msg.includes('already')) changes.push('MCP server already registered')
    else warn.push('MCP registration skipped (install the `claude` CLI, then re-run): ' + serverPath)
  }

  // 3. install the Stop + PostToolUse hooks into ~/.claude/settings.json
  try {
    const added = installHooks()
    changes.push(
      added.length
        ? 'installed hooks (~/.claude/settings.json): ' + added.join(', ')
        : 'all live-edit hooks already present',
    )
  } catch (e) {
    warn.push('hook install failed: ' + e.message)
  }

  console.log('\ngloss setup:')
  for (const c of changes) console.log('  ✓ ' + c)
  for (const w of warn) console.log('  ! ' + w)
  console.log('\nTry it:  gls demo   (or: gls review samples/welcome.md)\n')
  process.exit(warn.length ? 1 : 0)
}

// Install the two live-edit hooks idempotently, returning the names of the ones
// actually added (empty if both were already present).
function installHooks() {
  const settingsPath = path.join(os.homedir(), '.claude', 'settings.json')
  const bin = path.join(appRoot, 'bin', 'gloss.js')
  let settings = {}
  try {
    settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'))
  } catch {
    /* no settings yet → start fresh */
  }

  const specs = [
    { event: 'Stop', command: `node ${bin} hook stop`, marker: 'gloss.js hook stop', name: 'Stop' },
    {
      event: 'PostToolUse',
      command: `node ${bin} hook edit`,
      marker: 'gloss.js hook edit',
      matcher: 'Edit|Write|MultiEdit|NotebookEdit',
      name: 'PostToolUse(edit)',
    },
    {
      event: 'PostToolUse',
      command: `node ${bin} hook claim`,
      marker: 'gloss.js hook claim',
      matcher: 'mcp__gloss__review_markdown',
      name: 'PostToolUse(claim)',
    },
    {
      event: 'PreToolUse',
      command: `node ${bin} hook intent`,
      marker: 'gloss.js hook intent',
      matcher: 'mcp__gloss__review_markdown',
      name: 'PreToolUse(intent)',
    },
  ]

  const added = []
  for (const spec of specs) {
    const res = upsertHook(settings, spec)
    settings = res.settings
    if (res.added) added.push(spec.name)
  }

  if (added.length) {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf8')
  }
  return added
}

// ---- gls [folder] (browse) --------------------------------------------------
async function runBrowse(args) {
  let folder = '.'
  let port = 5173
  let open = true

  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--port') port = Number(args[++i])
    else if (a === '--no-open') open = false
    else if (a === '-h' || a === '--help') {
      console.log('Usage:')
      console.log('  gls [folder] [--port N] [--no-open]      browse & comment')
      console.log('  gls demo [--reset] [--no-open]           getting-started playground')
      console.log('  gls review <file.md> [--json] [--no-open] [--timeout MS]')
      console.log('  gls resolve <file.md> <id...> [--json]   mark comments resolved')
      console.log('  gls list [--json]                        view / close open sessions')
      console.log('  gls setup                                link + register MCP + hooks')
      process.exit(0)
    } else if (!a.startsWith('-')) folder = a
  }

  const root = path.resolve(process.cwd(), folder)
  process.env.GLOSS_ROOT = root

  const { createServer } = await import('vite')
  const server = await createServer({
    configFile: path.join(appRoot, 'vite.config.js'),
    root: appRoot,
    server: { port, open },
  })
  await server.listen()

  const url = `http://localhost:${server.config.server.port}`
  console.log(`\n  gls → ${url}`)
  console.log(`  serving markdown from: ${root}\n`)
}
