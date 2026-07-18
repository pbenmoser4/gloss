// User-configurable settings. Rebind the comment hotkey here — no need to touch
// any other file. Syntax is tinykeys': "$mod" is Cmd on macOS / Ctrl elsewhere,
// and the final token is a KeyboardEvent.code (e.g. "KeyM", "KeyK", "Slash").
export const config = {
  commentHotkey: '$mod+Shift+KeyM', // ⌘⇧M (mac) / Ctrl+Shift+M (win/linux)
  suggestHotkey: '$mod+Shift+KeyU', // ⌘⇧U — suggest an edit on the selection, or an insertion at the caret
  switchPanelHotkey: '$mod+Shift+Period', // ⌘⇧. — toggle the right panel: Comments ↔ Notes
  workflowHotkey: '$mod+Shift+KeyK', // ⌘⇧K — run an agentic workflow on the selection / whole doc
  // (avoid ⌘⇧N / ⌘⌥N — browsers reserve those for new-window variants)

  // Agentic workflows, shown in the ⌘⇧K picker. Each is a named instruction the
  // agent applies to the current selection (or the whole document when nothing
  // is selected). Add your own: { name, hint, instruction, agentId? }.
  // agentId references an agent in the registry (.gloss/agents.yml or ~/.gloss/agents.yml);
  // when set, the orchestrating harness routes this workflow to that agent instead of
  // handling it inline.
  workflows: [
    {
      name: 'Concision pass',
      hint: 'Tighten the prose without losing meaning',
      instruction:
        'Do a concision pass: tighten the prose, cut filler and redundancy, ' +
        'and keep the meaning and voice intact.',
      agentId: 'data-verifier'
    },
  ],
}
