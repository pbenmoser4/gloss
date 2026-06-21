# Welcome to gloss

This is a **read-only** markdown viewer with lightweight commenting. Select any
text below and press `⌘⇧M` (Mac) or `Ctrl+Shift+M` to attach a comment.

## How the loop works

1. An LLM writes a proposal to a `.md` file.
2. You open it here, highlight passages, and leave comments.
3. Comments are saved to a sibling `welcome.comments.json` file.
4. The LLM reads that JSON, takes your feedback into account, and revises.

> Comments anchor to exact character offsets in this text. Because the document
> never changes underneath them, the anchors never drift.

### A code block to try commenting on

```js
function greet(name) {
  return `Hello, ${name}!`
}
```

Try selecting "never drift" above and leaving a note. Links work too —
[open the Markdown spec](https://commonmark.org/) in a new tab.
