# gloss

A lightweight, locally-run web UI for **reading** markdown files and attaching
**comments** that are stored to an adjacent JSON file LLMs can easily find.

![gloss — read-only markdown review with anchored comments and a notes pad](docs/preview.svg)

The intended loop: an LLM proposes something in a `.md` → you read it here and
leave anchored comments → the LLM reads the comments JSON and revises → repeat.

- **Read-only** rendering (GitHub-flavored markdown). The text never changes, so
  comment anchors never drift.
- **Text-offset anchoring** — comments pin to exact character ranges in the
  rendered text, plus the literal quoted text as a convenience.
- **Keyboard-first** — the document carries a real text caret: arrow keys
  navigate, `⌥`/`⌘`+arrows jump by word/line, and `⇧` selects (e.g. `⇧⌥→`
  selects a word). Hotkeys: `⌘⇧M` comment on selection · `⌘⇧U` suggest an edit ·
  `⌘⇧K` workflow palette · `⌘⇧.` toggle Comments/Notes panel · `⌘↵` save · `Esc`
  cancel. All four action hotkeys are configurable in `src/config.js`.
- **Suggest changes** — type or delete directly in the document (Google
  Docs–style) to propose an edit inline, or select text and press `⌘⇧U` to open
  a suggestion composer. Each suggestion is stored in the sidecar alongside plain
  comments and painted in the document with a strikethrough/insertion marker.
  Applied suggestions **auto-resolve** once the file matches the proposed text.
- **Agentic workflows** — press `⌘⇧K` to open a command palette that dispatches a
  named instruction to the agent (scoped to your selection, or the whole
  document). Add your own in `src/config.js`; the default ships a **Concision
  pass**.
- **Freeform notes** — a side-by-side scratchpad for notes about the file that
  aren't tied to any comment. Markdown shortcuts format as you type
  (`**bold**`, `_italic_`, `` `code` ``, `- ` / `1. ` lists, ```` ``` ````
  blocks); no toolbar, no chrome. Toggle the right panel between **Comments**
  and **Notes** with `⌘⇧.`. Notes are stored as markdown in the same
  `*.comments.json` file (see below). On Chromium browsers (Chrome/Brave; not
  Arc) the notes can **pop out** into a floating, always-on-top window (Document
  Picture-in-Picture) — manually via the `⇱` button, or **automatically when you
  switch away from the tab** (Spotify-style, via a silent media session) — so you
  can keep jotting while you chase links elsewhere. It folds back inline when you
  return, and tears down on close.
- **Version history** — in agent-backed MCP sessions every agent edit is
  snapshotted automatically. A `↺ Changes` button appears in the toolbar; click
  it to browse the change log and view block-level diffs of what the agent
  changed. Each change-set can be **selectively reverted** back onto the live
  document — hunks whose text was edited since are skipped. History is cleared
  when the session ends (it exists to serve revert during a session, not as
  permanent git history).
- **CLI** — launch on any folder; every `.md` under it is browsable.

## Install

```bash
cd gloss
npm install && npm run setup
```

`npm run setup` is idempotent and does everything in one go: links the **`gls`**
command onto your `PATH`, registers the MCP server (`claude mcp add`, user
scope), and installs the **Stop + PostToolUse hooks** that keep live-edit turns
looping, signal the UI when the agent edits, and correlate each review to its
Claude session. It reports exactly what it changed. (Run it again any time; it
won't duplicate.)

## Use

The command is **`gls`** (with `gloss` kept as an alias). If you skipped
`npm run setup`, link it onto your `PATH` once with `npm link`.

**New to gloss? Take the interactive tour:**

```bash
gls review samples/welcome.md
```

`samples/welcome.md` is a live walkthrough — it teaches you commenting, keyboard
navigation, the notes pad, pop-out notes, and the review loop by having you try
each one right in the UI.

### `gls demo` — the resettable playground

For a longer, *editable* tour — and a repeatable test bed for hacking on gloss
itself — open the playground:

```bash
gls demo            # open (state persists across runs)
gls demo --reset    # start over from the pristine template
```

It's a verbose guided document (`samples/playground/`) with a section per
feature: comments, keyboard navigation, notes, suggest mode, workflows, version
history, agent review, and a kitchen sink of markdown edge cases. It ships with
a seeded comment and three seeded suggestions (a replacement, a deletion, an
insertion) so accept/reject/resolve flows are testable immediately. `--reset`
restores the document, the seeded comments, and the version history byte for
byte, so every run starts from the exact same experience. The pristine
templates are committed; the working copies are gitignored.

Launch on a folder (defaults to the current directory):

```bash
gls ./docs                # or: npm start -- ./docs
```

This opens a browser with a list of every `.md` file under `./docs`. Click one
to read and comment. Flags: `--port N`, `--no-open`.

### `gls review` — blocking single-file review

The CLI twin of the MCP tool (below): open one file, **block** until you click
**Done reviewing** (or close the tab), then print the gathered comments + notes.

```bash
gls review ./proposal.md            # human-readable summary
gls review ./proposal.md --json     # machine-readable, clean JSON on stdout
```

The `--json` form prints the same result shape the MCP tool returns, so any
script, agent, or CI step that can run a shell command gets the same blocking
review loop — no MCP client required. Flags: `--json`, `--no-open`,
`--timeout MS`. Progress (the URL) goes to stderr so stdout stays pure JSON.

To open a specific file directly:

```
http://localhost:5173/?path=/absolute/path/to/file.md
```

Or just run `npm run dev` and pass `?path=...` yourself.

### `gls list` — manage open sessions

See every open review across all projects and close them out:

```bash
gls list            # interactive: ↑/↓ move · x close · r refresh · q quit
gls list --json     # machine-readable dump (also used when piped)
```

Each row shows the file, whether the owning process is **●live** or an
**○orphan** (left behind by a crashed session), and its age. Closing a live
review ends it gracefully — exactly like clicking **Done**, so its agent gets a
normal `mode:"done"`; orphans are just reaped. Handy when a review is stuck or
you've lost track of what's running.

### `gls resolve` — mark comments resolved

CLI twin of the MCP `resolve_comments` tool: mark addressed comments or
suggestions `resolved: true` in the sibling JSON.

```bash
gls resolve ./proposal.md <id> [<id> ...]   # human-readable
gls resolve ./proposal.md <id> --json        # machine-readable
```

Gloss owns the sidecar JSON — use this (or the MCP tool) rather than editing
it by hand.

## The comments file (LLM-facing contract)

Comments for `notes.md` are written to `notes.comments.json` in the same folder:

```json
{
  "version": 1,
  "file": "/abs/path/to/notes.md",
  "notes": "## freeform notes\n\nmarkdown the reviewer typed, not tied to a comment",
  "comments": [
    {
      "id": "0b3c…",
      "anchor": { "start": 142, "end": 168 },
      "quote": "the exact text that was highlighted",
      "body": "the user's comment",
      "resolved": false,
      "createdAt": "2026-06-15T12:00:00.000Z"
    },
    {
      "id": "1d4e…",
      "type": "suggestion",
      "anchor": { "start": 210, "end": 230 },
      "quote": "original text",
      "proposed": "replacement text",
      "context": { "before": "…preceding text…", "after": "…following text…" },
      "resolved": false,
      "createdAt": "2026-06-15T12:01:00.000Z"
    }
  ],
  "highlights": [
    {
      "id": "2e5f…",
      "quote": "text the agent changed",
      "note": "tightened the opening sentence",
      "createdAt": "2026-06-15T12:02:00.000Z"
    }
  ]
}
```

`anchor.start`/`end` are character offsets into the rendered plain text;
`quote` is the literal highlighted text. An LLM can grep `*.comments.json`,
read each `quote` + `body`, and revise the source `.md` accordingly. The
optional `notes` field holds freeform markdown the reviewer wrote in the Notes
panel — general feedback that isn't anchored to a specific passage.

**Suggestions** (`type: "suggestion"`) are concrete proposed edits from the
reviewer. `quote` is the text to replace (empty = insertion), `proposed` is
the replacement (empty = deletion), and `context` holds the surrounding text so
the suggestion can be re-anchored if the file changes. The `mode:"done"` MCP
return separates them from plain comments; applied suggestions auto-resolve.

**Highlights** are agent-written change markers (written by `highlight_changes`
— see below). They carry no stored offsets; the UI re-anchors them by their
`quote` at render time. The reviewer dismisses them when done; they never
require a `resolve_comments` call.

Each plain comment also carries some optional bookkeeping fields you can usually
ignore when just reading feedback: `status` is the live-edit lifecycle —
`"saved"` (the default, a normal batch comment), then `"queued"` → `"working"`
→ `"done"` as a "send now" comment is dispatched to the agent (with a
`queuedAt` timestamp); `editedAt` is set if the reviewer amended the body after
first writing it.

## MCP server (LLM-driven review)

An MCP server exposes three tools so an LLM can request human review of a `.md`
file it wrote, read the comments back, and close them out. It's the same blocking
flow as `gls review` (the shared core lives in `lib/review.js`) — use MCP for an
in-loop agent that awaits the result as a tool call, and the CLI for humans,
scripts, or shell-only agents.

`review_markdown` blocks and returns one of two shapes:

- **`{ mode: "critical", comment, remaining, notes, instruction }`** — the
  reviewer clicked "send now" on a comment or suggestion, requesting an
  immediate edit. Apply what `comment` asks for, then **call `review_markdown`
  again with the same path** to continue. Repeat until `mode:"done"`. The UI
  stays open across these re-invocations; version history snapshots each edit
  automatically.
- **`{ mode: "done", comments, suggestions, notes, commentsPath }`** — the
  reviewer clicked **Done reviewing** (or closed the tab). `comments` are
  freeform feedback; `suggestions` are concrete proposed edits. Apply each
  suggestion by replacing its `quote` with `proposed` (empty `quote` = insert,
  empty `proposed` = delete). Applied suggestions auto-resolve; call
  `resolve_comments` for plain comments and for any suggestion you decline. A
  comment with `orphaned: true` refers to text no longer in the document (its
  anchor offsets are stale) — infer intent from its `quote` and `body`.

The typical agent loop: write a proposal to a `.md` → call `review_markdown` →
loop on `mode:"critical"` edits → on `mode:"done"`, apply/resolve the batch.

`resolve_comments({ path, ids })` marks addressed comments or suggestions
`resolved: true` (gloss keeps owning the JSON — the agent never hand-edits it).
Resolved items fold under **Show resolved** and drop out of the next review's
open set. The CLI twin is `gls resolve <file.md> <id…>`.

`highlight_changes({ path, highlights })` lets the agent mark what it changed
right after editing the file (typically before re-invoking `review_markdown`).
Each highlight is a `{ quote, note }` — the exact text to mark plus a short
explanation. Highlights are anchored by their quote at render time and painted
distinctly from reviewer comments; the reviewer dismisses them when done with no
resolve call needed.

`npm run setup` already registers this for you (with the correct absolute path).
To do it by hand instead, register it once, globally (available in every
project) — from the gloss repo root:

```bash
claude mcp add --scope user gloss -- node "$(pwd)/mcp/server.js"
```

Scopes: `--scope user` = all projects (recommended) · `--scope project` =
committed `.mcp.json` for a shared repo · `--scope local` = current project only.

Tool input: `{ "path": "/abs/file.md", "timeoutMs"?: number }`
(omit `timeoutMs` to wait indefinitely).

## License

[MIT](LICENSE) © Percival Moser
