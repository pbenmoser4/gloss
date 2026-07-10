// Floating "Comment" button that appears just above a text selection, the way
// Google Docs / Notion surface commenting. Purely presentational: App owns the
// selection state and decides when to render this. In re-attach mode (an
// orphaned comment is waiting for a new anchor) the same pill offers
// "Re-attach here" instead.
export default function SelectionToolbar({ rect, onComment, reattach = false }) {
  if (!rect) return null
  // Center horizontally over the selection, hover just above it. Clamp into the
  // viewport so it never spills off-screen for selections near the edges.
  const top = Math.max(8, rect.top - 44)
  const left = Math.min(Math.max(60, rect.left + rect.width / 2), window.innerWidth - 60)
  return (
    <div className="sel-toolbar" style={{ top, left }} role="toolbar">
      <button
        // Use onMouseDown so the click fires before the selection is cleared.
        onMouseDown={(e) => {
          e.preventDefault()
          onComment()
        }}
      >
        {reattach ? (
          <>
            <span className="sel-toolbar-icon">📌</span> Re-attach here
          </>
        ) : (
          <>
            <span className="sel-toolbar-icon">💬</span> Comment
            <kbd>⌘⇧M</kbd>
          </>
        )}
      </button>
    </div>
  )
}
