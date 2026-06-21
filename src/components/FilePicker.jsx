// Shown when gloss is launched on a folder (via the CLI) without a specific
// file. Lists the markdown files found under the root so you can pick one.
export default function FilePicker({ root, files, onPick }) {
  return (
    <div className="picker">
      <header className="picker-header">
        <h1>gloss</h1>
        <p className="root">{root}</p>
      </header>
      {files.length === 0 ? (
        <p className="empty">No .md files found in this folder.</p>
      ) : (
        <ul className="file-list">
          {files.map((f) => (
            <li key={f.path}>
              <button onClick={() => onPick(f.path)}>
                <span className="file-rel">{f.rel}</span>
                {f.comments > 0 && <span className="badge">{f.comments}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
