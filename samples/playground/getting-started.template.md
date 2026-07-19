# Gloss Playground: Getting Started

Welcome to the **gloss playground** — a getting-started guide that doubles as a
test bed. Every section below teaches one feature, then hands you verbose filler
prose to practice on. Mangle it freely: highlight it, comment on it, suggest
edits, run workflows, revert history. When you want a clean slate, quit and run:

```
gls demo --reset
```

That restores this document, its seeded comments, and its version history to
exactly this pristine state, byte for byte.

The filler text tells the (entirely fictional) story of the Marrow Point
lighthouse archive. None of it is true, all of it is editable.

## 1. Comments and highlights

Select any text, press `⌘⇧M` (or `Ctrl+Shift+M`), type a note, and save with
`⌘↵`. The comment lands as a card in the right-hand gutter, anchored to your
selection. Click a highlight to jump to its card; click a card to jump back.
One comment ships pre-seeded on this section — find its highlight, click it,
and try resolving it.

The lighthouse at Marrow Point kept its logbooks for one hundred and nine
years without interruption. The keepers recorded weather, shipping, the
temperament of the lamp, and — in the quieter decades —
the quiet consensus of the harbor about who owed whom a favor. Reading the
logs in sequence is like watching a small town think out loud, one evening at
a time.

When the light was automated in 1974, the logbooks went into fourteen tea
chests and the tea chests went into the basement of the harbormaster's office,
where they absorbed damp and were forgotten with remarkable efficiency. The
restoration society found them in 2019, under a sail, under a broken dinghy,
under sixty years of deliberate not-looking.

## 2. Keyboard navigation

The document has a real text caret even in read-only mode. Practice on the
dense lists below — every binding works without touching the mouse:

- **Arrows** move the caret; **PageUp/PageDown** and **⌘↑/⌘↓** jump further.
- **⌥←/⌥→** move by word; **⌘←/⌘→** jump to the start or end of a line.
- Hold **⇧** with any motion to select — `⇧⌥→` grabs the next word.
- With a selection made entirely by keyboard, `⌘⇧M` comments on it.

Things the keepers logged, in descending order of frequency:

1. Wind, in seventeen distinct informal categories
2. Ships sighted, with increasingly opinionated marginalia
   1. Cargo vessels, noted tersely
   2. Pleasure craft, noted with suspicion
   3. The ferry, noted only when late
3. Lamp maintenance, wick trimmings, and oil deliveries
4. Visitors, birds, and one memorable escaped cow

## 3. Notes

Press `⌘⇧.` to flip the right panel to the **Notes** pad — freeform markdown
with live formatting that autosaves as you type. Not every thought belongs
anchored to a line; this is where the rest go. On Chrome or Brave the `⇱`
button pops the notes into a small always-on-top window.

## 4. Suggest changes

Select text and press `⌘⇧U` to propose a replacement or deletion; place a bare
caret and press `⌘⇧U` to propose an insertion. You can also just start typing
(or deleting) anywhere in the document — direct edits are captured as
suggestions too. Either way they render Google-Docs-style — strikethrough on
the original, the proposal inline — and can be accepted or rejected from their
cards. **Three suggestions ship
pre-seeded on the paragraphs below**: a replacement, a deletion, and an
insertion. Accept some, reject others, then add your own.

The committee will publish the interim findings before the autumn recess.
Nobody on the committee believes the deadline, but it appears in the minutes,
and the minutes are what the committee answers to. A schedule, once written
down, acquires a kind of independent citizenship.

The archive contains roughly four hundred unsorted manuscripts. Sorting them
is the restoration society's stated purpose, its principal activity, and the
thing it has made the least progress on, in that order.
Every catalogue entry is checked against the ledger. The ledger itself has
not been checked against anything since 1951, a fact the society prefers to
discuss at the end of meetings, when everyone is standing up.

These two paragraphs are deliberately near-duplicates, to stress the tolerant
context matching that re-anchors suggestions after nearby edits land. The
first crate held charts of the eastern approach, annotated in a small firm
hand. Try suggesting different edits to the same phrase in each paragraph.

These two paragraphs are deliberately near-duplicates, to stress the tolerant
context matching that re-anchors suggestions after nearby edits land. The
second crate held charts of the eastern approach, annotated in a looser hand.
Try suggesting different edits to the same phrase in each paragraph.

## 5. Workflows

Press `⌘⇧K` with a selection to run an agentic workflow on just that text, or
with no selection to run one on the whole document. The paragraph below is
written to be improved — run a concision pass on it and watch the suggestions
come back:

It is arguably the case that, broadly speaking, the various and sundry
documents which are held within the archive could potentially be considered to
be of some possible interest to those researchers who may, at some future
point in time, wish to undertake the process of conducting research into the
general topic area of the maritime history of the region and its environs.

## 6. Version history and revert

During an agent-backed session, every agent edit is snapshotted, and the
change-sets can be reverted block by block. To exercise it: run a workflow on
the paragraph below, then open the history panel and walk the changes back.

The fog bell was cast in Bristol, shipped as ballast, and hung from a timber
frame that the first keeper judged inadequate in his second week. His proposed
replacement frame was approved after eleven years, by which point he had
built it anyway.

## 7. Agent review

From a terminal, an agent (or you) can open this document for a blocking
review with `gls review samples/playground/getting-started.md`, leave
comments, and let the agent address them. Comments marked critical dispatch to
the agent immediately; the rest are collected when the review ends.

The last keeper left a note taped inside the lamp housing. It read, in full:
"The light does the work. You are here for the fog." The restoration society
has adopted this as an unofficial motto, printed on mugs, and misquoted it on
the mugs.

## 8. Kitchen sink

Structural edge cases for rendering, anchoring, and suggest-mode round-trips.

A table:

| Crate | Contents                  | Condition   |
| ----- | ------------------------- | ----------- |
| 1     | Charts, eastern approach  | Water-stained |
| 2     | Charts, eastern approach  | Fair        |
| 3     | Logbooks, 1871–1902       | Good        |
| 14    | One boot, provenance unknown | Excellent |

A code block:

```js
export function trimWick(lamp) {
  if (lamp.wick.length > MAX_WICK) {
    lamp.wick = lamp.wick.slice(0, MAX_WICK) // the keeper's whole job, in essence
  }
  return lamp
}
```

A blockquote with emphasis, inline `code`, and a [link](https://commonmark.org/):

> The *entire* discipline of lighthouse keeping, wrote the inspector in 1888,
> consists of **doing very little, constantly** — a phrase the `logbook`
> renders as "routine maintenance."

Deep nesting, unicode, and emoji — café, naïve, Marrow Pöint, 灯台, 🕯️⚓:

- Level one
  - Level two, with a much longer line of text than its parent so that
    wrapping behavior inside nested list items gets exercised too
    - Level three
      - Level four, which is deep enough for anyone

Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor
incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis
nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.
Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore
eu fugiat nulla pariatur.

---

*End of the playground. `gls demo --reset` puts everything back.*
