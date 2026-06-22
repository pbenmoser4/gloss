# Live edit mode — design

Status: **draft — revised after review #1**

A way to make tactical updates to a `.md` file through an agent interaction,
without triggering a full "Done reviewing" cycle.

## Goal

Let a reviewer push a single comment to the calling agent for an immediate,
targeted edit — and keep reviewing — instead of having to end the session and run
the whole write → review → done → revise loop for one small change.

## Architecture: (A) reuse the calling agent

We use **the same Claude Code agent** that invoked `review_markdown` — it already
has the repo context, the file-edit tools, and your permissions. No API key, no
second agent.

**MCP-only.** Live edit requires a *calling agent*, which only exists when gloss
is opened through the MCP `review_markdown` tool. The `gls review` CLI and the
folder-browse mode are launched by a human with **no agent attached**, so the
"send now" affordance is **hidden there** — those modes are batch-commenting
only. gloss distinguishes the two via an `agent-backed` flag the MCP server sets
(the CLI does not).

The cost, accepted explicitly: this is **turn-based, not token-streaming**. While
a tool call is blocking, the agent is suspended; MCP can't stream into it. You
see a finished edit when the agent's turn completes, not tokens as they generate.
(Token-streaming would require gloss to own the LLM call — a *different*, embedded
agent without your session context. Out of scope; see Non-goals.)

## Two tiers of comments

This is the load-bearing simplification.

- **Batch (default).** A comment is just saved to `*.comments.json`. Nothing is
  sent to the agent. Handled at **Done commenting** — today's flow, unchanged. No
  mid-session edits.
- **Critical ("send now").** Explicitly dispatched to the agent for an immediate
  edit. Only critical comments drive the live loop, and only in an agent-backed
  (MCP) session.

So live editing is **opt-in per comment**. Most comments never trigger a reload.

## The turn loop

The key thing: **the UI is never closed during the loop.** "Returning from the
tool" means the MCP tool call *resolves and hands one comment to the agent* — the
browser window and the vite server **stay alive** (we keep the server up across
turns; it only tears down on a real Done). The agent gets a value back; you keep
looking at the same window.

```mermaid
sequenceDiagram
    participant R as Reviewer (gloss UI)
    participant G as gloss server
    participant A as Agent (Claude Code)
    participant H as Stop hook

    A->>G: review_markdown()  — parks/blocks; UI stays open
    R->>G: mark a comment "critical"
    G-->>A: return that comment (tool resolves; UI NOT closed)
    A->>A: edit the source .md
    Note over A,G: PostToolUse hook → gloss stages a deferred reload + re-anchor
    A-->>H: turn ends
    H->>G: read session state
    G-->>H: open + queued
    H-->>A: block → "call review_markdown to continue"
    A->>G: review_markdown()  — re-parks, same live UI
    Note over R,G: loop until the reviewer clicks Done
    R->>G: Done commenting
    G-->>A: return remaining comments + notes (batch pass)
    A-->>H: turn ends
    H->>G: read session state
    G-->>H: closed
    H-->>A: allow stop
```

## Robustness via Claude Code hooks (not prompts)

The loop's weak point is "will the agent reliably re-enter `review_markdown`?" We
make that deterministic with hooks in `settings.json`, not instructions in a
prompt / CLAUDE.md.

- **`Stop` hook — the loop guarantee.** On each turn end, the hook scans
  `~/.gloss/sessions/*.json` and matches one to its own Claude session by `cwd`.
  If that session is open with queued criticals, it returns
  `{"decision":"block","reason":"gloss live-review open — call review_markdown to
  continue"}`, deterministically continuing the agent. Terminates cleanly when
  gloss marks the session done (guarded against runaway).
- **`PostToolUse` (Edit|Write) hook — the edit signal.** When the agent edits the
  file under review, the hook drops a marker in the gloss session dir, so gloss
  stages the deferred reload + re-anchor without polling.

Honest limit: hooks **gate and inform; they can't act.** A hook can't call an MCP
tool — only the agent can. So the *final* re-invocation is still the model's
action; the hook just re-asks, deterministically, every turn until done. That
converts "did it remember?" into "it's re-prompted every turn." Big robustness
win, short of literally forcing the call. That's the ceiling in path (A).

## Session state & concurrency

Multiple live reviews can run at once across multiple Claude sessions, so session
state is **per-session, never global**:

- Each review writes `~/.gloss/sessions/{id}.json` (random `{id}`) holding
  `{ status, file, cwd, port, pendingCritical }`. The **Done sentinel and
  liveness are scoped to that `{id}`** — not the file's folder — so two reviews of
  files in the same directory don't collide (today's `<dir>/.gloss-done` must move
  under the session id).
- The `Stop` hook reads the Claude session's `cwd` from stdin and force-continues
  only if some `~/.gloss/sessions/*.json` is `open` with a matching `cwd`. The MCP
  server is spawned per Claude session, so its `process.cwd()` matches.

**Known limit:** correlation is by `cwd`, so two Claude sessions in the *same*
directory each running a review can't be told apart — the hook would nudge both.
Exact correlation needs the Claude `session_id` in the gloss blob, which the MCP
server doesn't natively receive; resolvable later via a `SessionStart` hook that
records `{session_id → cwd}`, or if Claude exposes the id to MCP servers.

## First-run onboarding

Live edit only works if the MCP server **and** the hooks are installed, so
first-run setup has to be one smooth, guided flow — not a scavenger hunt.

Bootstrap can't go through `gls` — it isn't on `PATH` until setup links it. So the
entry point is an npm script run from the clone (no `gls` required yet):

```bash
npm install && npm run setup
```

`npm run setup` (a thin wrapper over `node bin/…`) then:

1. links the `gls` command onto `PATH` (`npm link`),
2. registers the MCP server (`claude mcp add … gloss …`),
3. installs the `Stop` + `PostToolUse` hooks into `settings.json`,
4. prints "you're ready — try `gls review samples/welcome.md`".

After that, `gls` exists, so `gls setup` can re-run the same steps. It must be
idempotent (safe to re-run) and report exactly what it changed.

## Deferred, user-controlled reload

Edits never hijack the view. When the agent edits:

1. gloss stages the new content in the background and computes re-anchoring.
2. A quiet indicator appears — `N updates ready ▾`.
3. The reviewer **applies on demand**. Multiple edits **aggregate** into one
   apply (reload jumps straight to the latest file, not through intermediates).

**Stale-content rule:** while updates are staged, the reviewer reads stale text
even though the file has advanced. A critical "send now" therefore **applies
pending updates first**, so live sends are always against current content.
Non-critical comments may be authored against stale text freely (reconciled at
batch time).

## Re-anchoring (fail-loud)

Once the agent edits, gloss's "document never changes" invariant is broken for
that session, so offsets can shift. On apply / at batch time, re-anchor **every
still-open comment — batch comments included**, so the eventual Done pass still
points each comment at the right text:

- Re-locate each comment by its stored **`quote`** (exact match) and update
  offsets.
- A dispatched critical comment is **consumed** → marked resolved; no re-anchor.
- **If the quote no longer exists or now matches ambiguously, do not guess.** The
  comment is *orphaned*: gloss moves it into the **notes** section in the form

  ```
  HEADLESS_COMMENT> {original_quote}: {comment_body}
  ```

  so the feedback is preserved (and still seen by the agent on the next turn, as
  notes are read-only context) rather than silently mis-highlighted or lost.

## Notes as read-only context

The agent edits **only the source `.md`**; gloss owns `*.comments.json`, where
notes live — so the agent can't write notes itself. Each turn passes the current
notes to the agent as **read-only context** ("standing reviewer notes — honor
these"). The one exception is gloss's *own* `HEADLESS_COMMENT>` orphan lines
above, which gloss appends. Notes inform edits; the agent never modifies them.

## Queue UX

gloss drives the sequence and owns the state:

- Returns critical #1, waits for the agent's re-entry (= #1 done), marks it
  resolved, re-anchors the rest, returns #2, …
- Each queued item shows `waiting on agent — Nth in line`; the active one shows
  `working…`.

## Comment lifecycle

`draft → saved` (batch) — or — `draft → queued → working → done | orphaned`
(critical). Auto-resolve on completion; orphaned = re-anchor failed → moved to
notes as a `HEADLESS_COMMENT>` line.

## Non-goals (for now)

- **Token streaming** — requires the embedded-agent (B) architecture; not pursued.
- **Diff view** of what the agent changed — high value, deferred.
- **Ambient critical comments** when the agent isn't in an active review — live
  edits only work inside an open, agent-backed `review_markdown` session.

## Decisions (resolved in review)

- **Session files:** `~/.gloss/sessions/{id}.json`, per-session, multi-session
  safe (see Session state & concurrency).
- **Queue transport:** extend `*.comments.json` with a per-comment
  `status: "saved" | "queued" | "working" | "done" | "orphaned"` (default
  `"saved"`; `"queued"` = send now). No sibling file; backward-compatible.
- **Hook scope:** user-level `~/.claude/settings.json`, inert unless a session is
  open. `--project` flag for committed team setup.
- **Acceptance:** auto-resolve on agent completion; verify at apply time and
  re-fire a critical if wrong. No required per-comment acceptance.

## Open questions

- `Stop`-hook ↔ Claude-session correlation when two sessions share a `cwd`
  (cwd-keying is the v1; `session_id` would make it exact).
- Whether Claude exposes a `session_id` to MCP servers / hooks we can use for
  precise correlation — worth a spike before building the hook.
