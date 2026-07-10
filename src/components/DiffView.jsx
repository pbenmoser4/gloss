import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { diffBlocks } from '../diff'

// Inline, Notion-style changes rendering: the block diff of two markdown
// versions, painted in place of the normal document. Every block still renders
// as real markdown — a removed heading stays a heading, just struck and
// tinted — so the "show changes" view reads like the document, not a patch.
export default function DiffView({ before, after }) {
  const ops = diffBlocks(before, after)
  return (
    <>
      {ops.map((op, i) =>
        op.type === 'same' ? (
          <Markdown key={i} remarkPlugins={[remarkGfm]}>
            {op.block}
          </Markdown>
        ) : (
          <div key={i} className={op.type === 'removed' ? 'diff-removed' : 'diff-added'}>
            <Markdown remarkPlugins={[remarkGfm]}>{op.block}</Markdown>
          </div>
        ),
      )}
    </>
  )
}
