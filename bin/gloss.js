#!/usr/bin/env node
// gloss CLI (command: `gls`, with `gloss` kept as an alias).
//
//   gls [folder] [--port N] [--no-open]        browse & comment on every .md
//   gls review <file.md> [--json] ...          block on a single-file review
//   gls setup                                  link + register MCP + install hooks
//   gls hook stop                              (internal) the Stop hook
//
// vite is imported lazily so the fast paths (hook, setup) don't pull it in —
// the Stop hook runs on every agent turn-end and must stay cheap.
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import net from 'node:net'

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)

if (argv[0] === 'review') await runReview(argv.slice(1))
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

const truncate = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

// ---- gls hook stop ----------------------------------------------------------
// Claude Code Stop hook: if a gloss live review is still open for this cwd, block
// the stop and tell the agent to re-call review_markdown — making the turn loop
// deterministic instead of relying on the model to remember.
async function runHook(args) {
  if (args[0] !== 'stop') process.exit(0)

  let input = ''
  process.stdin.setEncoding('utf8')
  for await (const chunk of process.stdin) input += chunk
  let data = {}
  try {
    data = JSON.parse(input)
  } catch {
    /* no/garbled payload → allow stop */
  }
  // Already nudged once and the agent stopped again → give up, avoid a loop.
  if (data.stop_hook_active) process.exit(0)

  const cwd = data.cwd || process.cwd()
  const sessionsDir = path.join(os.homedir(), '.gloss', 'sessions')
  let live = null
  try {
    for (const f of fs.readdirSync(sessionsDir)) {
      if (!f.endsWith('.json')) continue
      try {
        const s = JSON.parse(fs.readFileSync(path.join(sessionsDir, f), 'utf8'))
        if (s.status === 'open' && s.agentBacked && s.cwd === cwd) {
          live = s
          break
        }
      } catch {
        /* skip unreadable blob */
      }
    }
  } catch {
    /* no sessions dir → allow stop */
  }

  // Validate the server is actually alive (don't get stuck on a crashed review).
  if (live && (await portAlive(live.port))) {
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
  }
  process.exit(0)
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

  // 3. install the Stop hook into ~/.claude/settings.json
  try {
    const added = installStopHook()
    changes.push(added ? 'installed the Stop hook (~/.claude/settings.json)' : 'Stop hook already present')
  } catch (e) {
    warn.push('hook install failed: ' + e.message)
  }

  console.log('\ngloss setup:')
  for (const c of changes) console.log('  ✓ ' + c)
  for (const w of warn) console.log('  ! ' + w)
  console.log('\nTry it:  gls review samples/welcome.md\n')
  process.exit(warn.length ? 1 : 0)
}

function installStopHook() {
  const settingsPath = path.join(os.homedir(), '.claude', 'settings.json')
  const command = `node ${path.join(appRoot, 'bin', 'gloss.js')} hook stop`
  let settings = {}
  try {
    settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'))
  } catch {
    /* no settings yet → start fresh */
  }
  settings.hooks = settings.hooks || {}
  settings.hooks.Stop = settings.hooks.Stop || []
  const present = settings.hooks.Stop.some((g) =>
    (g.hooks || []).some((h) => typeof h.command === 'string' && h.command.includes('gloss.js hook stop')),
  )
  if (present) return false
  settings.hooks.Stop.push({ hooks: [{ type: 'command', command }] })
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf8')
  return true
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
      console.log('  gls review <file.md> [--json] [--no-open] [--timeout MS]')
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
