# Welcome to gloss 👋

You're looking at a **live gloss session**. This document is read-only — but you
can highlight any part of it, attach comments, and jot freeform notes. Treat this
page as a hands-on tour: try each step right here as you read.

## 1. Leave your first comment

Select some text — try highlighting **this sentence** — then press `⌘⇧M` (macOS)
or `Ctrl+Shift+M`. A composer opens in the right-hand gutter, anchored to your
selection. Type a note, then `⌘↵` to save (or `Esc` to cancel).

Your comment now sits as a card on the right and the text stays highlighted.
Click a highlight to jump to its card, or click a card to jump back to the text.

## 2. Move around with the keyboard

The document has a real text caret even though you can't edit it:

- **Arrows** move the caret; **PageUp/PageDown** and **⌘↑/⌘↓** jump further.
- **⌥←/⌥→** move by word; **⌘←/⌘→** to the start/end of a line.
- Hold **⇧** with any of those to *select* — e.g. `⇧⌥→` selects the next word —
  then `⌘⇧M` to comment, entirely without the mouse.

## 3. Take freeform notes

Not every thought belongs on a specific line. Press `⌘⇧.` (or click the **Notes**
tab) to open the notes pad. It's markdown with live formatting — type `**bold**`,
`_italic_`, `` `code` ``, `- ` for a bullet, or `1. ` for a numbered list. It
autosaves as you type.

On Chrome or Brave, hit the `⇱` button — or just switch to another tab — and the
notes pop into a small floating window that stays on top, so you can keep jotting
while you read source links elsewhere.

## 4. Follow links

Links work: [open the CommonMark spec](https://commonmark.org/) in a new tab. The
gloss session keeps running while you read it.

## 5. Comment on anything — even code

```js
function greet(name) {
  return `Hello, ${name}!`
}
```

Select a couple of lines above and `⌘⇧M`. Anchors pin to exact characters, so a
comment never drifts from the text it's about.

> **Why it doesn't drift:** comments store character offsets into this rendered
> text. Because the document is read-only and never changes underneath them, the
> anchors stay valid forever.

## When you're done

Click **Done reviewing** (top right) or simply close the tab. gloss saves
everything and hands focus back to your terminal.

---

### Where it all goes

Everything you leave here is written to `welcome.comments.json`, right next to
this file:

- each **comment** keeps the exact quote, your note, and its character offsets;
- your **notes** are saved as markdown in a `notes` field.

That JSON is the contract an LLM reads to take your feedback and revise the
source. That's the whole loop: an agent proposes a `.md`, you review it here, and
it reads your comments + notes and revises — repeat until it's right.
