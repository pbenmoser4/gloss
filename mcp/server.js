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
import { reviewMarkdown } from '../lib/review.js'

async function main() {
  const mcp = new McpServer({ name: 'gloss', version: '0.1.0' })

  mcp.tool(
    'review_markdown',
    'Open a Markdown file in the gloss UI for a human to review read-only and leave anchored comments. Blocks until the human clicks "Done reviewing", then returns their comments inline (quote + body per comment), any freeform `notes` they wrote (markdown not tied to a specific passage), and the comments-file path. Use this to get human feedback on a proposal you wrote to a .md file, then revise it.',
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

  await mcp.connect(new StdioServerTransport())
}

// Only start the server when run directly (not when imported by a test).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error('[gloss-mcp]', e)
    process.exit(1)
  })
}
