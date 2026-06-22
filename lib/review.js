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

export function commentsPathFor(p) {
  return /\.md$/i.test(p) ? p.replace(/\.md$/i, '.comments.json') : p + '.comments.json'
}

// Open `file` for review and block until the human finishes.
//
// Options:
//   timeoutMs  max ms to wait for the human (0 = wait indefinitely)
//   open       launch the browser automatically (default true)
//   pollMs     sentinel poll interval
//   onStart    called once the server is listening, with { url, port }
//
// Resolves to { file, commentsPath, timedOut, count, comments, notes }.
export async function reviewMarkdown(
  file,
  { timeoutMs = 0, open = true, pollMs = 500, onStart, agentBacked = false } = {},
) {
  const abs = path.resolve(file)
  await fs.access(abs) // fail fast if the file doesn't exist
  const root = path.dirname(abs)

  // One review = one session id. State + the done signal live under it.
  const id = randomUUID()
  await fs.mkdir(SESSIONS_DIR, { recursive: true })
  const sessionFile = path.join(SESSIONS_DIR, `${id}.json`)
  const doneFile = path.join(SESSIONS_DIR, `${id}.done`)

  // Scope the dev server to this file's folder, mark it a blocking review (so a
  // closed tab ends it), and tell the API plugin where to drop the done signal.
  // (The folder-browse CLI omits these and stays up when a tab closes.)
  process.env.GLOSS_ROOT = root
  process.env.GLOSS_REVIEW = '1'
  process.env.GLOSS_SESSION_DONE = doneFile
  // Only agent-backed (MCP) sessions can dispatch "send now" comments; the CLI
  // human-review path leaves this off so the affordance stays hidden there.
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

  // Record the session so the live-edit Stop hook can find it (matched by cwd).
  await writeSession(sessionFile, {
    id,
    status: 'open',
    file: abs,
    cwd: process.cwd(),
    port,
    agentBacked,
    pendingCritical: 0,
    startedAt: new Date().toISOString(),
  })

  const url = `http://localhost:${port}/?path=${encodeURIComponent(abs)}`
  if (open) openInBrowser(url)
  onStart?.({ url, port })

  const startedAt = Date.now()
  let timedOut = false
  try {
    for (;;) {
      try {
        await fs.access(doneFile)
        break
      } catch {
        /* not done yet */
      }
      if (timeoutMs && Date.now() - startedAt > timeoutMs) {
        timedOut = true
        break
      }
      await sleep(pollMs)
    }
  } finally {
    await server.close()
    // vite's dep-optimizer keeps a shared esbuild service subprocess warm; it
    // only dies when its parent Node process exits, which a long-lived MCP
    // server never does. Without this, every review leaks an orphan esbuild.
    // The next review transparently re-spawns the service on demand.
    try {
      await esbuild.stop()
    } catch {
      /* nothing to stop */
    }
    await fs.rm(doneFile, { force: true })
    await fs.rm(sessionFile, { force: true })
    delete process.env.GLOSS_SESSION_DONE
    delete process.env.GLOSS_AGENT
    if (!timedOut) refocusTerminal()
  }

  const commentsPath = commentsPathFor(abs)
  let comments = []
  let notes = ''
  try {
    const data = JSON.parse(await fs.readFile(commentsPath, 'utf8'))
    comments = data.comments || []
    notes = data.notes || ''
  } catch {
    /* no comments file written */
  }
  const open_ = comments.filter((c) => !c.resolved)
  return {
    file: abs,
    commentsPath,
    timedOut,
    count: open_.length,
    comments: open_,
    notes, // freeform notes the reviewer left, not tied to any comment
  }
}
