// Block-level markdown diff — the engine behind version history (#4).
//
// A "block" is a run of non-blank lines (a paragraph, heading, list, fence…).
// Diffing whole blocks keeps rendering honest: a removed heading is still a
// heading when painted struck-through, because each side stays real markdown.
// Deliberately dependency-free and pure: the UI paints ops inline, and
// lib/history.js inverse-applies hunks for selective revert.

export function splitBlocks(md) {
  const s = (md || '').replace(/\r\n/g, '\n').trim()
  if (!s) return []
  return s.split(/\n{2,}/)
}

export const joinBlocks = (blocks) => blocks.join('\n\n')

// Longest-common-subsequence table over block string equality.
function lcs(a, b) {
  const n = a.length
  const m = b.length
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  return dp
}

// Diff two markdown strings into ordered ops:
//   { type: 'same' | 'removed' | 'added', block }
// 'removed' blocks exist only in `before`; 'added' only in `after`.
export function diffBlocks(before, after) {
  const a = splitBlocks(before)
  const b = splitBlocks(after)
  const dp = lcs(a, b)
  const ops = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      ops.push({ type: 'same', block: a[i] })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: 'removed', block: a[i] })
      i++
    } else {
      ops.push({ type: 'added', block: b[j] })
      j++
    }
  }
  while (i < a.length) ops.push({ type: 'removed', block: a[i++] })
  while (j < b.length) ops.push({ type: 'added', block: b[j++] })
  return ops
}

// Group ops into hunks — each a contiguous changed run with its unchanged
// anchor block (the nearest preceding 'same' block, null at document start):
//   { removed: [blocks], added: [blocks], contextBefore: block | null }
export function hunksFromOps(ops) {
  const hunks = []
  let context = null
  let current = null
  for (const op of ops) {
    if (op.type === 'same') {
      context = op.block
      current = null
      continue
    }
    if (!current) {
      current = { removed: [], added: [], contextBefore: context }
      hunks.push(current)
    }
    current[op.type].push(op.block)
  }
  return hunks
}

// Find the single contiguous occurrence of `seq` inside `blocks`; -1 when
// absent or ambiguous (the never-guess rule — same spirit as re-anchoring).
function uniqueIndexOfSeq(blocks, seq) {
  if (!seq.length) return -1
  let found = -1
  outer: for (let i = 0; i + seq.length <= blocks.length; i++) {
    for (let k = 0; k < seq.length; k++) {
      if (blocks[i + k] !== seq[k]) continue outer
    }
    if (found !== -1) return -1 // second occurrence → ambiguous
    found = i
  }
  return found
}

// Inverse-apply the change described by diff(before→after) onto `current`,
// hunk by hunk — the heart of selective revert. A hunk applies only when its
// footprint is still uniquely present in the current text:
//   - replacement/addition hunks locate their `added` blocks and swap in the
//     `removed` ones
//   - pure-deletion hunks re-insert the `removed` blocks after their unique
//     context block (or at the start when the change was at the top)
// Anything that no longer applies is skipped, never guessed. Returns the new
// content plus applied/skipped counts.
export function invertChange(before, after, current) {
  const hunks = hunksFromOps(diffBlocks(before, after))
  let blocks = splitBlocks(current)
  let applied = 0
  let skipped = 0

  for (const h of hunks) {
    if (h.added.length) {
      const at = uniqueIndexOfSeq(blocks, h.added)
      if (at === -1) {
        skipped++
        continue
      }
      blocks = [...blocks.slice(0, at), ...h.removed, ...blocks.slice(at + h.added.length)]
      applied++
    } else {
      // Pure deletion — nothing to find, so anchor on the context block.
      if (h.contextBefore === null) {
        if (blocks.length && uniqueIndexOfSeq(blocks, [h.removed[0]]) !== -1) {
          skipped++ // already present — don't duplicate
          continue
        }
        blocks = [...h.removed, ...blocks]
        applied++
        continue
      }
      const at = uniqueIndexOfSeq(blocks, [h.contextBefore])
      if (at === -1) {
        skipped++
        continue
      }
      blocks = [...blocks.slice(0, at + 1), ...h.removed, ...blocks.slice(at + 1)]
      applied++
    }
  }

  return { content: joinBlocks(blocks), applied, skipped }
}
