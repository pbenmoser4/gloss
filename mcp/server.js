#!/usr/bin/env node
// gloss MCP server.
//
// Exposes a single tool, `review_markdown`, that opens a .md file in the gloss
// UI, blocks until the human finishes reviewing, and returns their comments +
// notes. The blocking flow itself lives in ../lib/review.js, shared with the
// `gloss review` CLI command.
//
// Register globally (all projects):
//   claude mcp add --scope user gloss -- node /abs/path/to/mcp/server.js
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { addHighlights, closeAllSessions, resolveComments, reviewMarkdown } from '../lib/review.js'

async function main() {
  const mcp = new McpServer({ name: 'gloss', version: '0.1.0' })

  mcp.tool(
    'review_markdown',
    [
      'Open a Markdown file in the gloss UI for a human to review and comment on. Blocks until the next event and returns one of two shapes:',
      '',
      '- {"mode":"critical", comment, remaining, notes, instruction}: the reviewer marked a comment "send now" for an immediate edit. Apply the edit that `comment` asks for to the file, treating `notes` as standing read-only context (never modify the notes). If `comment.type` is "suggestion" it is a concrete edit — make the file read `comment.proposed` in place of `comment.quote` (empty `quote` = insert `proposed` at the point flanked by `comment.context.before`/`after`; empty `proposed` = delete `quote`). Then CALL review_markdown AGAIN with the same path to continue. Do not end your turn until a call returns mode:"done".',
      '- {"mode":"done", comments, suggestions, notes, commentsPath}: the reviewer finished (clicked Done or closed the tab). `comments` are freeform feedback (each with an `id`, quote + body). A comment with `orphaned: true` refers to text no longer in the document (its anchor offsets are stale) — infer intent from its quote and body. `suggestions` are concrete proposed edits (each with an `id`, `quote`, `proposed`, and `context`): apply each by making the file read `proposed` in place of `quote` (empty `quote` = insert at the `context` point; empty `proposed` = delete `quote`). `notes` is freeform markdown not tied to a passage. An applied suggestion AUTO-RESOLVES once the file matches its `proposed` text — no resolve call needed. For plain `comments`, and for any suggestion you decline (choose not to apply), call resolve_comments with those ids. The session is over.',
      '',
      'Typical use: write a proposal to a .md, call review_markdown, then loop on any mode:"critical" edits, and finally apply the mode:"done" suggestions (auto-resolve) and act on/resolve_comments the plain comments.',
    ].join('\n'),
    {
      path: z.string().describe('Absolute path to the .md file to review'),
      timeoutMs: z
        .number()
        .optional()
        .describe('Max milliseconds to wait for the human (default: wait indefinitely)'),
    },
    async ({ path: file, timeoutMs }) => {
      const result = await reviewMarkdown(file, { timeoutMs: timeoutMs || 0, agentBacked: true })
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    },
  )

  mcp.tool(
    'resolve_comments',
    [
      "Mark reviewer comments (or suggestions) resolved after you've addressed them —",
      'the way to close out the batch returned by review_markdown\'s mode:"done". Pass',
      'the `id` of each item you handled; resolved items drop out of the reviewer\'s open',
      "list and won't come back on the next review. Leave items you couldn't address",
      'open. Note: a suggestion you actually APPLIED auto-resolves once the file matches',
      'its proposal — you only need this to DECLINE a suggestion (close it without',
      'applying) or to close plain comments.',
    ].join('\n'),
    {
      path: z.string().describe('Absolute path to the reviewed .md file'),
      ids: z
        .array(z.string())
        .describe('The `id`s of the comments you addressed (from review_markdown)'),
    },
    async ({ path: file, ids }) => {
      const result = await resolveComments(file, ids)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    },
  )

  mcp.tool(
    'highlight_changes',
    [
      'Mark what you changed in a document under gloss review so the reader can skim just the deltas. Call this right AFTER editing the file (typically before re-invoking review_markdown to continue a live session).',
      '',
      'Each highlight is a `quote` — literal, contiguous text that exists VERBATIM in the CURRENT (post-edit) document, kept short (a phrase or sentence, not a whole section) — plus a `note` saying what changed and why. Highlights are painted in the UI distinctly from reader comments and the reader dismisses them when done; they are not comments and need no resolution. Do not re-send highlights from earlier turns.',
    ].join('\n'),
    {
      path: z.string().describe('Absolute path to the reviewed .md file'),
      highlights: z
        .array(
          z.object({
            quote: z
              .string()
              .describe('Exact text from the current document to highlight (short — a phrase or sentence)'),
            note: z.string().describe('What changed here and why'),
          }),
        )
        .describe('One entry per changed region'),
    },
    async ({ path: file, highlights }) => {
      const result = await addHighlights(file, highlights)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    },
  )

  await mcp.connect(new StdioServerTransport())

  // Reap any open review on shutdown so a closing Claude session can't leak an
  // orphan vite server + session blob (which a future Stop hook would re-open by
  // cwd match). The common path is the parent closing our stdin on session end;
  // an open review's vite server otherwise keeps this process alive indefinitely.
  let shuttingDown = false
  const shutdown = async (code) => {
    if (shuttingDown) return
    shuttingDown = true
    try {
      await closeAllSessions()
    } catch {
      /* best-effort */
    }
    process.exit(code)
  }
  process.stdin.on('end', () => shutdown(0))
  process.stdin.on('close', () => shutdown(0))
  process.on('SIGINT', () => shutdown(130))
  process.on('SIGTERM', () => shutdown(143))
}

// Only start the server when run directly (not when imported by a test).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error('[gloss-mcp]', e)
    process.exit(1)
  })
}
