#!/usr/bin/env node
// gloss CLI (command: `gls`, with `gloss` kept as an alias).
//
//   gls [folder] [--port N] [--no-open]        browse & comment on every .md
//   gls review <file.md> [--json] [--no-open] [--timeout MS]
//                                              block on a single-file review,
//                                              print the comments + notes
//
// `gls review` is the CLI twin of the MCP `review_markdown` tool: it opens one
// file, blocks until you click "Done" (or close the tab), then prints the
// gathered feedback — `--json` for machines, a readable summary otherwise.
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)

if (argv[0] === 'review') {
  await runReview(argv.slice(1))
} else {
  await runBrowse(argv)
}

// ---- gloss review <file> ----------------------------------------------------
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

  // Import the shared core lazily so plain `gloss` (browse) startup stays light.
  const { reviewMarkdown } = await import('../lib/review.js')

  let result
  try {
    result = await reviewMarkdown(path.resolve(process.cwd(), file), {
      open,
      timeoutMs,
      // Progress goes to stderr so --json keeps stdout clean.
      onStart: ({ url }) => {
        console.error(`\n  gls → ${url}`)
        console.error('  review open — click "Done reviewing" or close the tab when finished…\n')
      },
    })
  } catch (e) {
    console.error('gls review: ' + (e?.message || e))
    process.exit(1)
  }

  if (json) {
    process.stdout.write(JSON.stringify(result, null, 2) + '\n')
  } else {
    printSummary(result)
  }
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

// ---- gloss [folder] (browse) ------------------------------------------------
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
      process.exit(0)
    } else if (!a.startsWith('-')) folder = a
  }

  const root = path.resolve(process.cwd(), folder)
  process.env.GLOSS_ROOT = root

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
