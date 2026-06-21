import { useEffect } from 'react'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Markdown } from 'tiptap-markdown'

// A minimal markdown scratchpad for freeform notes about the file — notes that
// aren't tied to any comment. Markdown shortcuts format as you type (`_x_` and
// `*x*` → italic, `**x**` → bold, `` `x` `` → code, `- ` / `1. ` → lists,
// ```` ``` ```` → code block). No toolbar, no borders. Content round-trips
// to/from markdown so it lives in the sibling .comments.json.
const EXTENSIONS = [
  StarterKit.configure({
    heading: false,
    blockquote: false,
    horizontalRule: false,
    strike: false,
    underline: false,
    link: false,
  }),
  Markdown.configure({ html: false, transformPastedText: true, transformCopiedText: true }),
]

export default function NotesEditor({ value, onChange, active }) {
  const editor = useEditor({
    extensions: EXTENSIONS,
    content: value || '',
    editorProps: { attributes: { class: 'nt-content' } },
    onUpdate: ({ editor }) => onChange(editor.storage.markdown.getMarkdown()),
  })

  const isEmpty = useEditorState({ editor, selector: ({ editor }) => (editor ? editor.isEmpty : true) })

  // Focus the pad (cursor at end) whenever it becomes the active panel, so you
  // can start typing straight after hitting the toggle hotkey.
  useEffect(() => {
    if (active && editor) editor.commands.focus('end', { scrollIntoView: false })
  }, [active, editor])

  if (!editor) return null

  return (
    <div className="notes-editor">
      {isEmpty && (
        <div className="nt-placeholder" onMouseDown={() => editor.commands.focus()}>
          Freeform notes about this file — type markdown: <b>**bold**</b>, <i>_italic_</i>,{' '}
          <code>`code`</code>, <code>- </code> lists
        </div>
      )}
      <EditorContent editor={editor} />
    </div>
  )
}
