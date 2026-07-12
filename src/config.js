// User-configurable settings. Rebind the comment hotkey here — no need to touch
// any other file. Syntax is tinykeys': "$mod" is Cmd on macOS / Ctrl elsewhere,
// and the final token is a KeyboardEvent.code (e.g. "KeyM", "KeyK", "Slash").
export const config = {
  commentHotkey: '$mod+Shift+KeyM', // ⌘⇧M (mac) / Ctrl+Shift+M (win/linux)
  suggestHotkey: '$mod+Shift+KeyU', // ⌘⇧U — suggest an edit on the selection, or an insertion at the caret
  switchPanelHotkey: '$mod+Shift+Period', // ⌘⇧. — toggle the right panel: Comments ↔ Notes
  // (avoid ⌘⇧N / ⌘⌥N — browsers reserve those for new-window variants)
}
