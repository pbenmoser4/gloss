import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { tinykeys } from 'tinykeys'
import { config } from './config'
import { copyStylesTo, createSilentAudio, pipSupported } from './pip'
import {
  applyHighlights,
  applySuggestionMarkers,
  flattenText,
  getCaretOffset,
  getOffsetWithin,
  getSelectionOffsets,
  offsetFromPoint,
  rangeFromOffsets,
  scrollToOffset,
  selectionRect,
  sliceContext,
} from './anchoring'
import {
  fetchAgents,
  fetchComments,
  fetchEdits,
  fetchFile,
  fetchHistory,
  fetchList,
  fetchSession,
  fetchSnapshot,
  markDone,
  postApply,
  postRevert,
  saveComments,
} from './api'
import { locateUnique, mergeSuggestions, reanchorComments } from './reanchor'
import { mergeSidecar } from './merge'
import ChangesMenu from './components/ChangesMenu'
import CommentGutter from './components/CommentGutter'
import DiffView from './components/DiffView'
import NotesEditor from './components/NotesEditor'
import SelectionToolbar from './components/SelectionToolbar'
import WorkflowPicker from './components/WorkflowPicker'
import FilePicker from './components/FilePicker'

const getParam = (k) => new URL(window.location.href).searchParams.get(k)

function setPathParam(p) {
  const url = new URL(window.location.href)
  url.searchParams.set('path', p)
  window.history.pushState({}, '', url)
}

export default function App() {
  const [filePath, setFilePath] = useState(getParam('path'))
  const [listing, setListing] = useState(null) // { root, files } when no file chosen
  const [content, setContent] = useState('')
  const [comments, setComments] = useState([])
  const [highlights, setHighlights] = useState([]) // agent "what changed" markers
  const [agentHl, setAgentHl] = useState([]) // highlights + anchor located by quote in the rendered text
  const [notes, setNotes] = useState('')
  const [tab, setTab] = useState('comments') // 'comments' | 'notes'
  const [saving, setSaving] = useState(false)
  const [poppedOut, setPoppedOut] = useState(false) // notes editor is in a PiP window
  const [notesKey, setNotesKey] = useState(0) // bump to remount the main editor
  const [agentBacked, setAgentBacked] = useState(false) // MCP session → "send now"
  const [agents, setAgents] = useState([]) // merged agent registry from .gloss/agents.yml
  const [draftAgentId, setDraftAgentId] = useState(null) // agent selected in CommentComposer
  const [pendingCount, setPendingCount] = useState(0) // agent edits staged, not yet applied
  const panelRef = useRef(null) // right column, for pinning the notes editor
  const tabsRef = useRef(null) // the Comments/Notes tab bar (notes editor sits below it)
  const contentRef = useRef(content)
  contentRef.current = content
  const pendingContentRef = useRef(null) // latest staged file content awaiting apply
  const reanchorRef = useRef(false) // re-anchor on the next content render
  const queueAfterApplyRef = useRef(null) // comment id to queue once pending is applied
  const typingRef = useRef(null) // the suggestion currently being typed inline, or null
  // Where the caret belongs for the current pure-deletion burst: the active edge
  // of the struck range. Backspace eats left (start), forward-Delete eats right
  // (end), a cut/selection-delete keeps the caret at the selection's focus. null
  // falls back to anchor.start. Insertions ignore this (the marker owns the caret).
  const typingCaretRef = useRef(null)
  const suggestTimer = useRef(null) // debounce for persisting an in-progress typed suggestion
  const [draft, setDraft] = useState(null)
  const [reattachId, setReattachId] = useState(null) // orphaned comment awaiting a new anchor
  const [wfPicker, setWfPicker] = useState(null) // { selection } while the ⌘⇧K palette is open
  const [changesOpen, setChangesOpen] = useState(false) // the Changes dropdown
  const [snapshots, setSnapshots] = useState([]) // session history, newest first
  const [changesView, setChangesView] = useState(null) // { fromId, toId, label, fromContent, toContent }
  const [activeId, setActiveId] = useState(null)
  const [hoveredId, setHoveredId] = useState(null)
  const [selection, setSelection] = useState(null) // { start, end, quote, rect }
  const [showResolved, setShowResolved] = useState(false)
  const [toast, setToast] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [finished, setFinished] = useState(false)
  const docRef = useRef(null)

  // Refs mirror the latest comments/notes/highlights so saves never use a stale closure.
  const commentsRef = useRef(comments)
  commentsRef.current = comments
  const writeDocRef = useRef(null) // kept current below, after writeDoc is defined
  const notesRef = useRef(notes)
  notesRef.current = notes
  const highlightsRef = useRef(highlights)
  highlightsRef.current = highlights
  // Every highlight id the UI has ever displayed. Ones missing from state but
  // in this set were dismissed on purpose; ones missing from both are new
  // agent writes a save must not clobber (see mergeSidecar).
  const seenHighlightsRef = useRef(new Set())
  const noteSeenHighlights = (hls) => {
    for (const h of hls || []) seenHighlightsRef.current.add(h.id)
  }
  const notesTimer = useRef(null)
  const lastWriteRef = useRef(0) // throttle status polling right after a local write
  const editsRevRef = useRef(0) // last PostToolUse edit counter we staged against
  const pollTickRef = useRef(0) // counts ticks for the periodic content fallback
  // Where the caret should land after a comment composer closes (the anchor of
  // the text being commented on), so saving doesn't dump the caret at the top.
  const pendingCaret = useRef(null)
  // The doc text as last rendered, so the re-anchor pass can diff old vs new and
  // shift anchors below an edit — this keeps non-unique quotes (which can't be
  // relocated by search) anchored instead of orphaning them.
  const prevFlatRef = useRef(null)
  // The "pop out notes" picture-in-picture window + its React root.
  const pipWindowRef = useRef(null)
  const pipRootRef = useRef(null)
  // Auto-pop (Spotify-style): silent audio + media session.
  const audioRef = useRef(null)
  const autoPipArmed = useRef(false)
  const popOutRef = useRef(null) // always points at the latest popOutNotes

  const flash = (msg) => {
    setToast(msg)
    setTimeout(() => setToast(null), 1800)
  }

  // Keep the chosen file in sync with browser back/forward.
  useEffect(() => {
    const onPop = () => setFilePath(getParam('path'))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // Name the tab after the doc under review (the folder picker keeps plain
  // "gloss"), so multiple open reviews are tellable apart.
  useEffect(() => {
    const name = filePath ? filePath.split('/').pop() : null
    document.title = name ? `${name} · gloss` : 'gloss'
  }, [filePath])

  // Is there a calling agent (MCP session)? Gates the "send now" affordance.
  useEffect(() => {
    fetchSession()
      .then((s) => setAgentBacked(!!s.agentBacked))
      .catch(() => {})
  }, [])

  // Load the merged agent registry so the workflow picker and comment composer
  // can show routing options and embed agentId/agentSpec on dispatched items.
  useEffect(() => {
    fetchAgents()
      .then((r) => setAgents(r.agents || []))
      .catch(() => {})
  }, [])

  // Liveness channel: hold an SSE connection open for the life of the tab. When
  // the tab closes the socket drops, and the server (in MCP mode) treats that as
  // an end-of-review signal — same as clicking "Done". A reload reconnects fast
  // enough to fall inside the server's grace window, so it won't shut down.
  useEffect(() => {
    const es = new EventSource('/api/alive')
    return () => es.close()
  }, [])

  // Load: either a specific file, or the folder listing for the picker.
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    if (!filePath) {
      fetchList()
        .then((l) => !cancelled && setListing(l))
        .catch((e) => !cancelled && setError(String(e.message || e)))
        .finally(() => !cancelled && setLoading(false))
      return () => (cancelled = true)
    }
    Promise.all([fetchFile(filePath), fetchComments(filePath)])
      .then(([f, c]) => {
        if (cancelled) return
        setContent(f.content)
        setComments(c.comments || [])
        setHighlights(c.highlights || [])
        noteSeenHighlights(c.highlights)
        setNotes(c.notes || '')
        // The file may have changed since these comments were written (e.g. the
        // agent revised it between sessions), so their stored offsets can be
        // stale. Re-anchor against the freshly loaded text before painting.
        reanchorRef.current = true
      })
      .catch((e) => !cancelled && setError(String(e.message || e)))
      .finally(() => !cancelled && setLoading(false))
    return () => (cancelled = true)
  }, [filePath])

  // Agent highlights carry no stored offsets — locate each by its quote in the
  // freshly rendered text (unique match or nothing, same rule as re-anchoring).
  useLayoutEffect(() => {
    const docEl = docRef.current
    if (!docEl || !highlights.length) {
      setAgentHl((prev) => (prev.length ? [] : prev))
      return
    }
    // Use the marker-excluded flattened text — the same basis rangeFromOffsets
    // paints against. Raw textContent includes inline suggestion-marker text
    // (.gloss-sugg-ins), so locating against it drifts every highlight after a
    // marker by that marker's length (issue #44).
    const full = flattenText(docEl)
    setAgentHl(highlights.map((h) => ({ ...h, anchor: locateUnique(full, h.quote) })))
  }, [content, highlights, loading])

  // Repaint highlights whenever comments, content, draft, or emphasis change.
  // In changes view the doc renders a diff, so stored offsets are meaningless —
  // paint nothing rather than paint wrong.
  useEffect(() => {
    if (changesView) {
      applyHighlights(docRef.current, [], [], null, [])
      return
    }
    applyHighlights(docRef.current, comments, [activeId, hoveredId], draft, agentHl)
  }, [comments, content, activeId, hoveredId, draft, agentHl, changesView])

  // Draw each suggestion's proposed/inserted text inline (empty markers, so they
  // add no characters and can't shift offsets). Keyed only to content + comments:
  // <Markdown> rebuilds the doc DOM when `content` changes, wiping the markers, so
  // we re-inject then; the pass is idempotent (clears prior markers first).
  useLayoutEffect(() => {
    // In changes view the doc renders a diff, so stored offsets are meaningless.
    if (changesView) {
      applySuggestionMarkers(docRef.current, [])
      return
    }
    applySuggestionMarkers(docRef.current, comments)
    // Markers are re-injected each pass (which also splits text nodes at the
    // caret). While typing, drop the caret at the end of the proposed text so it
    // advances with what you type and the next keystroke keeps firing.
    if (typingRef.current) placeTypingCaret(typingRef.current)
  }, [comments, content, changesView])

  // Suggesting mode: the doc is contentEditable (for a real caret + native
  // selection), but we never actually mutate its text. Instead every edit
  // attempt is intercepted at the beforeinput layer and recorded as a
  // *suggestion* against the sidecar — Google-Docs style. Typing over a
  // selection replaces it; deleting a selection deletes it; typing at a bare
  // caret inserts. Successive keystrokes extend the same in-progress suggestion.
  useEffect(() => {
    const el = docRef.current
    if (!el) return
    el.addEventListener('beforeinput', onDocBeforeInput)
    el.addEventListener('keydown', onDocKeyDown)
    el.addEventListener('cut', onDocCut)
    el.addEventListener('paste', onDocPaste)
    el.addEventListener('blur', commitTyping)
    return () => {
      el.removeEventListener('beforeinput', onDocBeforeInput)
      el.removeEventListener('keydown', onDocKeyDown)
      el.removeEventListener('cut', onDocCut)
      el.removeEventListener('paste', onDocPaste)
      el.removeEventListener('blur', commitTyping)
    }
  }, [content, changesView])

  const focusDoc = useCallback(() => docRef.current?.focus({ preventScroll: true }), [])

  // Refocus the doc AND put the caret back where it was. Focusing the
  // contentEditable doc alone drops the caret at the top of the page, so any
  // overlay that steals focus (the workflow palette) must restore through this.
  const focusDocAt = useCallback(
    (start, end = start) => {
      focusDoc()
      const range = rangeFromOffsets(docRef.current, start, end)
      if (!range) return
      range.collapse(false)
      const sel = window.getSelection()
      sel.removeAllRanges()
      sel.addRange(range)
    },
    [focusDoc],
  )

  // The notes editor is position:fixed (so document scroll never clips it at the
  // bottom). Sync its box to the gutter column, and track the tab bar's bottom
  // edge as it transitions from in-flow to sticky, so the editor always sits just
  // beneath the tabs in every scroll position. rAF-throttled.
  useLayoutEffect(() => {
    if (tab !== 'notes') return
    const el = panelRef.current
    const tabsEl = tabsRef.current
    if (!el || !tabsEl) return
    let raf = 0
    const measure = () => {
      raf = 0
      const r = el.getBoundingClientRect()
      el.style.setProperty('--notes-left', `${r.left}px`)
      el.style.setProperty('--notes-width', `${r.width}px`)
      el.style.setProperty('--notes-top', `${tabsEl.getBoundingClientRect().bottom}px`)
    }
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(measure)
    }
    measure()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [tab, content])

  // Keep keyboard focus on the doc while reading (so arrows drive the caret, not
  // the page scroll). Refocus when returning to the Comments tab or loading a
  // file, and — after a comment composer closes — restore the caret to the text
  // that was commented on rather than letting it snap to the top.
  useEffect(() => {
    if (tab !== 'comments' || draft || !content) return
    focusDoc()
    const caret = pendingCaret.current
    if (!caret) return
    pendingCaret.current = null
    const range = rangeFromOffsets(docRef.current, caret.start, caret.end)
    if (!range) return
    range.collapse(false) // place the caret at the end of the commented span
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(range)
  }, [tab, content, draft, focusDoc])

  // Track text selection inside the doc to surface the floating "Comment" pill.
  useEffect(() => {
    if (!filePath) return
    const onSelectionChange = () => {
      const offsets = getSelectionOffsets(docRef.current)
      const rect = selectionRect()
      // Selecting a different span while mid-type ends the current suggestion.
      if (typingRef.current && offsets) {
        const a = typingRef.current.anchor
        if (offsets.start !== a.start || offsets.end !== a.end) commitTyping()
      }
      if (offsets && rect) setSelection({ ...offsets, rect })
      else setSelection(null)
    }
    document.addEventListener('selectionchange', onSelectionChange)
    return () => document.removeEventListener('selectionchange', onSelectionChange)
  }, [filePath])

  const startComment = useCallback((sel) => {
    const s = sel || getSelectionOffsets(docRef.current)
    if (!s) return flash('Select some text first')
    setTab('comments')
    pendingCaret.current = { start: s.start, end: s.end } // restore here on close
    setDraft({ kind: 'comment', start: s.start, end: s.end, quote: s.quote })
    setSelection(null)
    setActiveId(null)
    window.getSelection()?.removeAllRanges()
  }, [])

  // Suggest an edit: on a range → replace/delete that text; on a bare caret →
  // insert at that point. Stores context (text flanking the anchor) so the
  // suggestion can be re-anchored and its application detected after the agent
  // consumes the quoted text. See src/reanchor.js.
  const startSuggestion = useCallback((sel) => {
    const doc = docRef.current
    const full = flattenText(doc)
    const range = sel || getSelectionOffsets(doc)
    let start
    let end
    let quote
    if (range) {
      ;({ start, end, quote } = range)
    } else {
      const caret = getCaretOffset(doc)
      if (caret == null) return flash('Select text to change, or place the cursor to insert')
      start = caret
      end = caret
      quote = ''
    }
    setTab('comments')
    pendingCaret.current = { start, end }
    setDraft({ kind: 'suggestion', start, end, quote, context: sliceContext(full, start, end) })
    setSelection(null)
    setActiveId(null)
    window.getSelection()?.removeAllRanges()
  }, [])

  // Open the workflow palette, capturing the selection BEFORE the palette's
  // input steals focus (which collapses it). No selection → whole document.
  const openWorkflowPicker = useCallback(() => {
    if (!config.workflows?.length) return
    setTab('comments')
    // Capture the selection AND the bare caret: the palette's input steals focus
    // (collapsing both), and whichever existed is restored when it closes.
    setWfPicker(
      (open) =>
        open || {
          selection: getSelectionOffsets(docRef.current),
          caret: getCaretOffset(docRef.current),
        },
    )
  }, [])

  // Global hotkeys: comment on selection, run a workflow, toggle the right panel.
  useEffect(() => {
    if (!filePath) return
    const unsub = tinykeys(window, {
      [config.commentHotkey]: (e) => {
        if (wfPicker || changesView) return
        e.preventDefault()
        startComment()
      },
      [config.suggestHotkey]: (e) => {
        if (wfPicker || changesView) return
        e.preventDefault()
        startSuggestion()
      },
      [config.workflowHotkey]: (e) => {
        if (draft || changesView) return // don't yank focus out of an open composer
        e.preventDefault()
        openWorkflowPicker()
      },
      [config.switchPanelHotkey]: (e) => {
        e.preventDefault()
        setTab((t) => (t === 'comments' ? 'notes' : 'comments'))
      },
    })
    return () => unsub()
  }, [filePath, startComment, startSuggestion, openWorkflowPicker, draft, wfPicker, changesView])

  // Write the whole sibling document (comments + notes) in one shot. The write
  // replaces the file, and the review server patches the same file (resolving
  // dispatched comments, appending highlights) — so first re-read and merge:
  // never downgrade a done/resolved comment, never drop an unseen highlight.
  const writeDoc = async (over = {}) => {
    lastWriteRef.current = Date.now() // pause status polling so it can't clobber this
    let payload = {
      version: 1,
      file: filePath,
      notes: over.notes !== undefined ? over.notes : notesRef.current,
      comments: over.comments !== undefined ? over.comments : commentsRef.current,
      // Always carried through: the POST replaces the whole sidecar, so leaving
      // this out would clobber highlights the agent just wrote.
      highlights: over.highlights !== undefined ? over.highlights : highlightsRef.current,
    }
    try {
      const current = await fetchComments(filePath)
      const merged = mergeSidecar(payload, current, seenHighlightsRef.current)
      // Adopt anything the merge rescued so the UI reflects what's written.
      if (JSON.stringify(merged.comments) !== JSON.stringify(payload.comments))
        setComments(merged.comments)
      if (JSON.stringify(merged.highlights) !== JSON.stringify(payload.highlights)) {
        setHighlights(merged.highlights)
        noteSeenHighlights(merged.highlights)
      }
      payload = merged
      lastWriteRef.current = Date.now() // the read took time; re-arm the pause
    } catch {
      /* merge is best-effort — an unreadable file shouldn't block the save */
    }
    return saveComments(filePath, payload).catch((e) => flash('Save failed: ' + e.message))
  }
  writeDocRef.current = writeDoc

  // In an agent-backed session the dispatch loop flips comment statuses
  // (queued → working → done) in the file, and the agent edits the .md itself.
  // Each tick reflects status changes live. Content is re-read (and STAGED, not
  // auto-applied, so the reader isn't yanked mid-read) when the PostToolUse hook
  // bumps the edit counter — the deterministic signal — or, as a fallback for
  // sessions without the hook installed, every FALLBACK_TICKS ticks regardless.
  // Skip right after a local write so we never overwrite the user's change.
  const FALLBACK_TICKS = 5
  useEffect(() => {
    if (!filePath || !agentBacked) return
    const t = setInterval(async () => {
      if (Date.now() - lastWriteRef.current < 1200) return
      try {
        const c = await fetchComments(filePath)
        const next = c.comments || []
        setComments((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
        const nextHl = c.highlights || []
        setHighlights((prev) => (JSON.stringify(prev) === JSON.stringify(nextHl) ? prev : nextHl))
        noteSeenHighlights(nextHl)

        const { rev } = await fetchEdits().catch(() => ({ rev: editsRevRef.current }))
        const edited = rev !== editsRevRef.current
        editsRevRef.current = rev
        pollTickRef.current = (pollTickRef.current + 1) % FALLBACK_TICKS
        if (!edited && pollTickRef.current !== 0) return

        const f = await fetchFile(filePath)
        const fresh = f.content
        if (fresh !== contentRef.current && fresh !== pendingContentRef.current) {
          pendingContentRef.current = fresh
          setPendingCount((n) => n + 1)
        }
      } catch {
        /* transient */
      }
    }, 1200)
    return () => clearInterval(t)
  }, [filePath, agentBacked])

  // Apply staged edits on demand. Aggregates: jumps straight to the latest file.
  const applyUpdates = useCallback(() => {
    const next = pendingContentRef.current
    if (next == null) return
    pendingContentRef.current = null
    setPendingCount(0)
    reanchorRef.current = true
    // Resolve workflow comments that were waiting for this apply
    const cur = commentsRef.current
    if (cur.some((c) => c.status === 'pending-apply')) {
      const updated = cur.map((c) =>
        c.status === 'pending-apply' ? { ...c, status: 'done', resolved: true } : c,
      )
      commentsRef.current = updated
      setComments(updated)
      writeDocRef.current({ comments: updated }) // write before the poll can overwrite
    }
    setContent(next) // triggers the re-anchor pass below once it renders
  }, [])

  // If a workflow finishes without editing the file (no pending content to apply),
  // resolve its pending-apply comments immediately rather than leaving them stranded.
  useEffect(() => {
    if (pendingCount > 0) return
    const cur = commentsRef.current
    if (!cur.some((c) => c.status === 'pending-apply')) return
    const updated = cur.map((c) =>
      c.status === 'pending-apply' ? { ...c, status: 'done', resolved: true } : c,
    )
    commentsRef.current = updated
    setComments(updated)
    writeDoc({ comments: updated })
  }, [pendingCount])

  // After applied content renders, re-anchor every open comment by its quoted
  // text. Exact unique match → new offsets; otherwise it's flagged orphaned and
  // kept as a first-class comment in the Unanchored section (fail-loud — never
  // silently wrong), where it can be re-attached, resolved, or deleted.
  useLayoutEffect(() => {
    if (!reanchorRef.current) return
    const docEl = docRef.current
    // On a fresh load the doc isn't mounted until `loading` flips false; keep the
    // flag and retry on that render (loading is in the deps) rather than dropping
    // the pass against an empty container.
    if (!docEl) return
    reanchorRef.current = false
    const full = flattenText(docEl)
    const queueId = queueAfterApplyRef.current
    queueAfterApplyRef.current = null
    const { comments: reanchored, orphanedCount } = reanchorComments(comments, full, {
      queueId,
      prevText: prevFlatRef.current,
    })
    const nextComments = mergeSuggestions(reanchored, full)

    // Idempotent: if nothing moved or orphaned (e.g. opening an unchanged file),
    // don't churn state or rewrite the file.
    const changed =
      nextComments.length !== comments.length ||
      nextComments.some((c, i) => c !== comments[i])
    if (!changed) return

    if (orphanedCount) {
      flash(
        `${orphanedCount} comment${orphanedCount === 1 ? '' : 's'} lost ${
          orphanedCount === 1 ? 'its' : 'their'
        } anchor — see Unanchored`,
      )
    }

    setComments(nextComments)
    // Always persist the re-anchored offsets, even when a comment only *moved*:
    // otherwise the background status-poll re-reads the file's pre-edit anchor
    // and clobbers the correction, so the highlight drifts.
    writeDoc({ comments: nextComments })
  }, [content, loading])

  // Snapshot the rendered doc text AFTER the re-anchor pass (declaration order
  // guarantees this runs second in the same commit), so the NEXT pass diffs
  // against what this content actually rendered as. Skipped in changes view —
  // the doc shows a diff there, not the document.
  useLayoutEffect(() => {
    if (changesView) return
    const docEl = docRef.current
    if (docEl && !loading) prevFlatRef.current = flattenText(docEl)
  }, [content, loading, changesView])

  const persist = (next) => {
    setComments(next)
    return writeDoc({ comments: next })
  }

  // Save the open draft. For a comment, `value` is the body; for a suggestion,
  // it's the proposed text (which may be '' — a deletion on a selected range).
  const saveDraft = (value) => {
    const base = {
      id: crypto.randomUUID(),
      anchor: { start: draft.start, end: draft.end },
      quote: draft.quote,
      resolved: false,
      createdAt: new Date().toISOString(),
    }
    const agent = draftAgentId ? agents.find((a) => a.id === draftAgentId) : null
    const item =
      draft.kind === 'suggestion'
        ? { ...base, type: 'suggestion', proposed: value, context: draft.context }
        : { ...base, body: value, ...(agent && { agentId: agent.id, agentSpec: agent.spec }) }
    setDraft(null)
    setDraftAgentId(null)
    setActiveId(item.id)
    snapshotUndo()
    persist([...comments, item])
  }

  // ── Suggesting mode (type / delete to suggest) ──────────────────────────────

  // Persisting an in-progress typed suggestion is debounced so each keystroke
  // doesn't POST. lastWriteRef is bumped every stroke so the agent-poll loop
  // stays paused and can't clobber the in-progress edit between debounced saves.
  const scheduleSuggestPersist = () => {
    lastWriteRef.current = Date.now()
    clearTimeout(suggestTimer.current)
    suggestTimer.current = setTimeout(() => writeDoc({ comments: commentsRef.current }), 500)
  }
  // Upsert the in-progress suggestion. With `merge: true`, overlapping/touching
  // suggestions fold into it IMMEDIATELY (not just on commit) — so a deletion
  // swept across an existing card replaces it on the spot instead of leaving
  // both cards lingering until the next refocus. typingRef follows the merged
  // card so further keystrokes keep extending it.
  const upsertSuggestion = (s, { merge = false } = {}) => {
    const prev = commentsRef.current
    const i = prev.findIndex((c) => c.id === s.id)
    let next = i === -1 ? [...prev, s] : prev.map((c) => (c.id === s.id ? s : c))
    if (merge) {
      next = mergeSuggestions(next, flattenText(docRef.current))
      if (typingRef.current?.id === s.id) {
        const mine =
          next.find((c) => c.id === s.id) ||
          next.find(
            (c) =>
              c.type === 'suggestion' &&
              !c.resolved &&
              c.anchor.start <= s.anchor.start &&
              c.anchor.end >= s.anchor.end,
          )
        if (mine) typingRef.current = { ...mine }
      }
    }
    // Sync the ref NOW, not at render: a commit followed by a fresh upsert can
    // happen inside one input event, and the second step must see the first.
    commentsRef.current = next
    setComments(next)
    scheduleSuggestPersist()
  }

  // ── Undo/redo for suggestion authoring ──────────────────────────────────────
  // Native undo can't work here (beforeinput is fully intercepted; the DOM never
  // mutates), so we keep our own history of the comment list. One entry per
  // authoring ACTION (a typing burst, a composer save), not per keystroke —
  // ⌘Z removes the whole last suggestion, ⌘⇧Z brings it back.
  const undoStackRef = useRef([])
  const redoStackRef = useRef([])
  const snapshotUndo = () => {
    undoStackRef.current.push(commentsRef.current)
    if (undoStackRef.current.length > 100) undoStackRef.current.shift()
    redoStackRef.current = []
  }
  const undoSuggest = () => {
    const prev = undoStackRef.current.pop()
    if (!prev) return
    typingRef.current = null
    clearTimeout(suggestTimer.current)
    redoStackRef.current.push(commentsRef.current)
    persist(prev)
  }
  const redoSuggest = () => {
    const next = redoStackRef.current.pop()
    if (!next) return
    typingRef.current = null
    clearTimeout(suggestTimer.current)
    undoStackRef.current.push(commentsRef.current)
    persist(next)
  }
  const removeSuggestionById = (id) => {
    const next = commentsRef.current.filter((c) => c.id !== id)
    commentsRef.current = next
    setComments(next)
    scheduleSuggestPersist()
  }
  // Stop extending the current typed suggestion. It's already saved; a no-op
  // (nothing struck and nothing typed) is discarded rather than left as clutter.
  const commitTyping = () => {
    const t = typingRef.current
    if (!t) return
    typingRef.current = null
    typingCaretRef.current = null
    clearTimeout(suggestTimer.current)
    if (!t.quote && !t.proposed) return removeSuggestionById(t.id)
    // Fold this suggestion into any it overlaps. The merged card keeps the newest
    // id (this one), so the active selection carries over.
    const merged = mergeSuggestions(commentsRef.current, flattenText(docRef.current))
    commentsRef.current = merged
    setComments(merged)
    setActiveId(t.id)
    writeDoc({ comments: merged })
  }
  // Drop a collapsed caret at `offset` in the document text.
  const setCaret = (offset) => {
    const r = rangeFromOffsets(docRef.current, offset, offset)
    if (!r) return
    r.collapse(true)
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(r)
  }
  // Put the caret at the end of a typed suggestion's proposed text (inside its
  // inline marker) so it advances as you type. A pure deletion has no marker:
  // its caret belongs at the START of the struck range — visibly "moved back",
  // and the next Backspace keeps eating leftward from there.
  const placeTypingCaret = (t) => {
    const doc = docRef.current
    if (!doc) return
    const node = doc.querySelector(`.gloss-sugg-ins[data-sugg-id="${t.id}"]`)?.firstChild
    if (!node) return setCaret(t.proposed ? t.anchor.end : (typingCaretRef.current ?? t.anchor.start))
    const r = document.createRange()
    r.setStart(node, node.length)
    r.collapse(true)
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(r)
  }

  // The flattened-text span a beforeinput event targets. The browser sizes this
  // range for us — a word for ⌥⌫, a line for ⌘⌫, the selection for cut — and
  // picks the correct side for forward vs backward delete. getOffsetWithin skips
  // marker text, so the offsets line up with the rest of our anchoring.
  const targetRange = (e, doc) => {
    const ranges = typeof e.getTargetRanges === 'function' ? e.getTargetRanges() : []
    if (!ranges.length) return null
    const r = ranges[0]
    let start = getOffsetWithin(doc, r.startContainer, r.startOffset)
    let end = getOffsetWithin(doc, r.endContainer, r.endOffset)
    if (start > end) [start, end] = [end, start]
    return { start, end }
  }

  // Build a suggestion for [start,end) in the flattened text: `quote` is the text
  // being deleted/replaced, `proposed` the text being added. Shared by every
  // authoring path so they produce identical shapes.
  const makeSuggestion = (full, start, end, quote, proposed) => ({
    id: crypto.randomUUID(),
    type: 'suggestion',
    anchor: { start, end },
    quote,
    proposed,
    context: sliceContext(full, start, end),
    resolved: false,
    createdAt: new Date().toISOString(),
  })

  // Commit any in-progress typing burst, then register `s` as its own
  // undo-atomic action. Shared by beforeinput, cut, and paste.
  const registerSuggestion = (s) => {
    if (typingRef.current) commitTyping()
    snapshotUndo() // one undo entry per authoring action — ⌘Z removes it whole
    typingRef.current = s
    setTab('comments')
    setActiveId(s.id)
    // Merge on creation: a delete/replace over existing suggestion cards folds
    // them in rather than stacking duplicates.
    upsertSuggestion(s, { merge: true })
  }

  // Cut and paste fire their own events, not beforeinput, so suggesting mode
  // intercepts them here. ⌘X marks the selection as a deletion suggestion and
  // (since we cancel the native cut) copies it to the clipboard itself; ⌘V
  // inserts the clipboard text as an insertion suggestion, replacing any
  // selection. Both use plain text so no markup leaks into the markdown.
  const onDocCut = (e) => {
    if (changesView) return
    const doc = docRef.current
    if (!doc) return
    const sel = getSelectionOffsets(doc)
    if (!sel) return // nothing selected — let the browser handle an empty cut
    e.preventDefault()
    const full = flattenText(doc)
    const text = full.slice(sel.start, sel.end)
    e.clipboardData?.setData('text/plain', text)
    // Keep the caret at the selection's focus, not forced to the struck run's
    // left edge — cut shouldn't teleport the caret to the start of the highlight.
    const so = window.getSelection()
    const focus =
      so?.focusNode && doc.contains(so.focusNode) ? getOffsetWithin(doc, so.focusNode, so.focusOffset) : sel.end
    registerSuggestion(makeSuggestion(full, sel.start, sel.end, text, ''))
    typingCaretRef.current = focus
  }
  const onDocPaste = (e) => {
    if (changesView) return
    const doc = docRef.current
    if (!doc) return
    e.preventDefault()
    const text = e.clipboardData?.getData('text/plain') || ''
    if (!text) return
    const full = flattenText(doc)
    const sel = getSelectionOffsets(doc)
    if (sel) registerSuggestion(makeSuggestion(full, sel.start, sel.end, full.slice(sel.start, sel.end), text))
    else {
      const caret = getCaretOffset(doc)
      if (caret == null) return
      registerSuggestion(makeSuggestion(full, caret, caret, '', text))
    }
  }

  const onDocKeyDown = (e) => {
    if (e.key === 'Escape' && typingRef.current) {
      e.preventDefault()
      commitTyping()
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.altKey) {
      // Native undo has nothing to undo (the DOM never mutates) — use ours.
      e.preventDefault()
      if (e.shiftKey) redoSuggest()
      else undoSuggest()
    }
  }

  const onDocBeforeInput = (e) => {
    e.preventDefault() // we never mutate the document itself
    if (changesView) return // diff rendering — offsets don't map to the document
    const doc = docRef.current
    if (!doc) return
    const type = e.inputType || ''
    if (type === 'historyUndo') return undoSuggest()
    if (type === 'historyRedo') return redoSuggest()
    const isInsert = type.startsWith('insert')
    const isDelete = type.startsWith('delete')
    // Enter suggests a paragraph break (blank line in markdown); ⇧Enter a soft
    // line break. Both render inside the marker via white-space: pre-wrap.
    const data =
      e.data != null
        ? e.data
        : e.dataTransfer
          ? e.dataTransfer.getData('text')
          : type === 'insertParagraph'
            ? '\n\n'
            : type === 'insertLineBreak'
              ? '\n'
              : ''
    const full = flattenText(doc)

    // Word/line deletes (⌥⌫, ⌘⌫) are discrete edits, not the char-by-char growth
    // the typing burst below handles — commit any burst in progress so they
    // register as their own suggestion sized to their range.
    const isBulkDelete = isDelete && (type.includes('Word') || type.includes('Line'))
    if (typingRef.current && isBulkDelete) commitTyping()

    // Extend the suggestion already being typed — but only if the caret is
    // still AT the burst. Arrow keys move the caret without ending the burst
    // (only clicks and range selections commit), so without this check a
    // keystroke somewhere else would extend the old suggestion and yank the
    // caret back to it. A wandered caret commits the burst and falls through
    // to start a fresh suggestion at the new spot.
    if (typingRef.current) {
      const t = typingRef.current
      const selNow = window.getSelection()
      const marker = doc.querySelector(`.gloss-sugg-ins[data-sugg-id="${t.id}"]`)
      const inMarker = !!(marker && selNow?.anchorNode && marker.contains(selNow.anchorNode))
      const caretNow = getCaretOffset(doc)
      const atBurst = t.proposed
        ? inMarker // typing burst: the caret lives inside the inline marker
        : caretNow === t.anchor.start || caretNow === t.anchor.end
      // Forward-delete at the tail of an insertion eats the document character
      // AFTER the insertion, not the insertion's own last char — commit the
      // burst and fall through to a fresh forward deletion at the caret. (A
      // Backspace here still shrinks the insertion, below.)
      const fwdPastInsertion = isDelete && type.endsWith('Forward') && !!t.proposed
      if (!atBurst || fwdPastInsertion) {
        commitTyping()
      } else {
        if (isInsert && data) {
          t.proposed += data
          upsertSuggestion({ ...t })
        } else if (isDelete) {
          if (t.proposed.length > 0) {
            t.proposed = t.proposed.slice(0, -1)
            upsertSuggestion({ ...t })
          } else if (t.quote) {
            // Pure deletion: keep eating, Docs-style. Backspace grows the struck
            // range leftward, forward-Delete grows it rightward. Growing into a
            // neighbouring suggestion folds it in immediately (merge: true).
            const fwd = type === 'deleteContentForward'
            if (fwd ? t.anchor.end >= full.length : t.anchor.start <= 0) return
            t.anchor = fwd
              ? { start: t.anchor.start, end: t.anchor.end + 1 }
              : { start: t.anchor.start - 1, end: t.anchor.end }
            t.quote = full.slice(t.anchor.start, t.anchor.end)
            t.context = sliceContext(full, t.anchor.start, t.anchor.end)
            typingCaretRef.current = fwd ? t.anchor.end : t.anchor.start // ride the moving edge
            upsertSuggestion({ ...t }, { merge: true })
          } else {
            // An insertion backspaced away to nothing → cancel it.
            typingRef.current = null
            removeSuggestionById(t.id)
            undoStackRef.current.pop() // the burst came to nothing — drop its undo entry
            return
          }
        }
        return
      }
    }

    // Start a fresh suggestion from the current selection or caret.
    const range = getSelectionOffsets(doc)
    let s = null
    let caretTarget = null // non-null overrides the default (anchor.start) caret rest
    const mk = (start, end, quote, proposed) => makeSuggestion(full, start, end, quote, proposed)
    if (range) {
      if (isDelete) s = mk(range.start, range.end, range.quote, '')
      else if (isInsert && data) s = mk(range.start, range.end, range.quote, data)
    } else if (isDelete) {
      // Collapsed caret: size the deletion to the browser's target range, which
      // already spans the right word/line for ⌥⌫ / ⌘⌫ and picks the correct side
      // for forward (DEL) vs backward (Backspace). Fall back to a single char.
      const tr = targetRange(e, doc)
      let start, end
      if (tr && tr.start !== tr.end) {
        ;({ start, end } = tr)
      } else {
        const caret = getCaretOffset(doc)
        if (caret == null) return
        if (type.endsWith('Forward') && caret < full.length) [start, end] = [caret, caret + 1]
        else if (!type.endsWith('Forward') && caret > 0) [start, end] = [caret - 1, caret]
        else return
      }
      s = mk(start, end, full.slice(start, end), '')
      if (type.endsWith('Forward')) caretTarget = end // forward delete rides the right edge
    } else if (isInsert && data) {
      const caret = getCaretOffset(doc)
      if (caret == null) return
      s = mk(caret, caret, '', data)
    }
    if (!s) return
    registerSuggestion(s)
    typingCaretRef.current = caretTarget
  }

  // Notes autosave (debounced) — coalesces keystrokes into one write.
  const onNotesChange = (md) => {
    setNotes(md)
    setSaving(true)
    clearTimeout(notesTimer.current)
    notesTimer.current = setTimeout(() => {
      writeDoc({ notes: md }).finally(() => setSaving(false))
    }, 600)
  }

  // Tear down the pop-out notes window and bring the editor back inline.
  const closePip = useCallback(() => {
    const root = pipRootRef.current
    pipRootRef.current = null
    pipWindowRef.current = null
    setPoppedOut(false)
    setNotesKey((k) => k + 1) // remount the inline editor with the latest notes
    if (root) setTimeout(() => root.unmount(), 0) // unmount outside the event
  }, [])

  // Pop the notes editor into a floating, always-on-top window (PiP) so you can
  // keep taking notes while you follow links in other tabs/apps. Requires a user
  // gesture, so it's wired to a button — once open, it survives tab switches.
  const popOutNotes = async () => {
    if (!pipSupported || pipWindowRef.current) return
    setTab('notes')
    try {
      const pip = await window.documentPictureInPicture.requestWindow({ width: 420, height: 520 })
      pipWindowRef.current = pip
      copyStylesTo(pip.document)
      pip.document.title = 'gloss · notes'
      const mount = pip.document.createElement('div')
      mount.className = 'pip-root'
      pip.document.body.appendChild(mount)
      const root = createRoot(mount)
      pipRootRef.current = root
      // Separate React root rooted in the PiP document → events work natively.
      root.render(<NotesEditor value={notesRef.current} onChange={onNotesChange} active />)
      setPoppedOut(true)
      pip.addEventListener('pagehide', closePip, { once: true })
    } catch {
      pipWindowRef.current = null // user denied / no gesture — stay inline
    }
  }

  popOutRef.current = popOutNotes

  // Arm Spotify-style auto-pop: a silent looping audio gives the page an active
  // media session, so the browser auto-fires `enterpictureinpicture` when you
  // switch away from the tab — we use it to pop the notes window out on its own.
  // Audio playback needs a user gesture, so we arm on the first interaction.
  useEffect(() => {
    if (!filePath || !pipSupported) return
    const arm = () => {
      if (autoPipArmed.current) return
      const audio = createSilentAudio()
      audio
        .play()
        .then(() => {
          autoPipArmed.current = true
          audioRef.current = audio
          try {
            const ms = navigator.mediaSession
            ms.metadata = new window.MediaMetadata({ title: 'gloss notes', artist: 'gloss' })
            ms.playbackState = 'playing'
            ms.setActionHandler('play', () => {})
            ms.setActionHandler('pause', () => {})
            // The browser fires this when it auto-PiPs on tab-switch.
            ms.setActionHandler('enterpictureinpicture', () => popOutRef.current?.())
          } catch {
            /* media session / action unsupported — manual button still works */
          }
          window.removeEventListener('pointerdown', arm)
          window.removeEventListener('keydown', arm)
        })
        .catch(() => {
          /* no gesture yet — keep listening */
        })
    }
    window.addEventListener('pointerdown', arm)
    window.addEventListener('keydown', arm)
    return () => {
      window.removeEventListener('pointerdown', arm)
      window.removeEventListener('keydown', arm)
    }
  }, [filePath])

  // When you come back to the gloss tab, fold the floating notes back inline.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'visible') pipWindowRef.current?.close()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])

  // Tear everything down on tab/browser close or unmount: close the PiP window,
  // stop the silent audio, and drop the media-session handler.
  useEffect(() => {
    const teardown = () => {
      pipWindowRef.current?.close()
      const a = audioRef.current
      if (a) {
        a.pause()
        a.removeAttribute('src')
        a.load()
      }
      try {
        navigator.mediaSession?.setActionHandler('enterpictureinpicture', null)
        if (navigator.mediaSession) navigator.mediaSession.playbackState = 'none'
      } catch {
        /* ignore */
      }
    }
    window.addEventListener('pagehide', teardown)
    return () => {
      window.removeEventListener('pagehide', teardown)
      teardown()
    }
  }, [])

  const activateComment = (c) => {
    setTab('comments')
    setActiveId(c.id)
    if (!c.orphaned && c.scope !== 'document')
      scrollToOffset(docRef.current, c.anchor.start, c.anchor.end)
  }
  const activateHighlight = (h) => {
    setTab('comments')
    setActiveId(h.id)
    if (h.anchor) scrollToOffset(docRef.current, h.anchor.start, h.anchor.end)
  }
  const persistHighlights = (next) => {
    setHighlights(next)
    return writeDoc({ highlights: next })
  }
  const dismissHighlight = (h) => persistHighlights(highlights.filter((x) => x.id !== h.id))
  const clearHighlights = () => persistHighlights([])
  const resolveComment = (c) => {
    if (reattachId === c.id) setReattachId(null)
    persist(
      comments.map((x) => {
        if (x.id !== c.id) return x
        if (!x.resolved) return { ...x, resolved: true }
        // Reopening clears how it was closed; an applied suggestion whose text
        // still shows the proposal will simply auto-resolve again on re-anchor.
        const { rejected, applied, ...rest } = x
        return { ...rest, resolved: false }
      }),
    )
  }

  // Accept a suggestion: the server splices the proposal into the source .md
  // (never-guess matching, snapshotted for revert) and returns the new text,
  // which rides the normal apply → re-anchor pipeline. The accepted card is
  // marked applied up front so the re-anchor pass can't orphan it.
  const acceptSuggestion = async (c) => {
    try {
      const r = await postApply(filePath, c)
      persist(
        comments.map((x) => (x.id === c.id ? { ...x, resolved: true, applied: true } : x)),
      )
      pendingContentRef.current = r.content
      applyUpdates()
      flash('✓ Suggestion applied')
    } catch (e) {
      flash('Accept failed: ' + (e?.message || e))
    }
  }

  const rejectSuggestion = (c) => {
    if (reattachId === c.id) setReattachId(null)
    persist(
      comments.map((x) => (x.id === c.id ? { ...x, resolved: true, rejected: true } : x)),
    )
  }
  const deleteComment = (c) => {
    if (reattachId === c.id) setReattachId(null)
    persist(comments.filter((x) => x.id !== c.id))
  }
  const editComment = (c, body) =>
    persist(
      comments.map((x) =>
        x.id === c.id ? { ...x, body, editedAt: new Date().toISOString() } : x,
      ),
    )

  // ---- version history (#4): changes menu, inline changes view, revert ----
  const openChangesMenu = async () => {
    try {
      const r = await fetchHistory(filePath)
      setSnapshots(r.snapshots || [])
      setChangesOpen(true)
    } catch (e) {
      flash('History unavailable: ' + e.message)
    }
  }

  // Enter changes view: fetch both snapshot contents and render their block
  // diff in place of the document. Commenting pauses (anchors would misalign).
  const viewChangeSet = async ({ fromId, toId, label }) => {
    setChangesOpen(false)
    try {
      const [from, to] = await Promise.all([
        fetchSnapshot(filePath, fromId),
        fetchSnapshot(filePath, toId),
      ])
      setDraft(null)
      setSelection(null)
      setActiveId(null)
      setReattachId(null)
      setChangesView({ fromId, toId, label, fromContent: from.content, toContent: to.content })
    } catch (e) {
      flash('Could not load change: ' + e.message)
    }
  }

  const exitChangesView = () => {
    setChangesView(null)
    focusDoc()
  }

  // Selective revert: inverse-apply this change-set's hunks onto the current
  // doc (server-side). Hunks whose region was edited since are skipped. The
  // reader initiated it, so the reverted content applies immediately.
  const revertChangesView = async () => {
    const cv = changesView
    if (!cv) return
    try {
      const r = await postRevert(filePath, cv.fromId, cv.toId)
      if (!r.applied) {
        flash(r.skipped ? 'Nothing reverted — that text has changed since' : 'Nothing to revert')
        return
      }
      const [f, c] = await Promise.all([fetchFile(filePath), fetchComments(filePath)])
      pendingContentRef.current = null
      setPendingCount(0)
      reanchorRef.current = true
      setContent(f.content)
      if (r.fullRestore) {
        setNotes(c.notes || '')
        setNotesKey((k) => k + 1)
      }
      setChangesView(null)
      flash(
        `Reverted ${r.applied} change${r.applied === 1 ? '' : 's'}` +
          (r.skipped ? ` — ${r.skipped} skipped (text changed since)` : ''),
      )
    } catch (e) {
      flash('Revert failed: ' + e.message)
    }
  }

  // Run a workflow: materialize it as a comment carrying the instruction, queued
  // for the agent — it rides the exact same dispatch loop, gutter card, and
  // resolve lifecycle as a "send now" comment. Scope is the selection captured
  // when the palette opened, or the whole document.
  const runWorkflow = (wf) => {
    const sel = wfPicker?.selection
    const caret = wfPicker?.caret
    setWfPicker(null)
    if (sel) focusDocAt(sel.start, sel.end)
    else if (caret != null) focusDocAt(caret)
    else focusDoc()
    const agent = wf.agentId ? agents.find((a) => a.id === wf.agentId) : null
    const comment = {
      id: crypto.randomUUID(),
      anchor: sel ? { start: sel.start, end: sel.end } : { start: 0, end: 0 },
      quote: sel ? sel.quote : '',
      scope: sel ? 'selection' : 'document',
      workflow: wf.name,
      body: wf.instruction,
      resolved: false,
      createdAt: new Date().toISOString(),
      ...(wf.agentId && { agentId: wf.agentId }),
      ...(agent && { agentSpec: agent.spec }),
    }
    setActiveId(comment.id)
    if (!agentBacked) {
      // No agent on the other end — save it as a plain comment for the batch.
      persist([...comments, comment])
      flash(`${wf.name} saved as a comment`)
      return
    }
    // Stale-content rule (same as "send now"): apply staged agent edits first so
    // the workflow dispatches against the current file, then queue via the
    // re-anchor pass. Otherwise queue immediately.
    if (pendingContentRef.current != null) {
      queueAfterApplyRef.current = comment.id
      persist([...comments, comment])
      applyUpdates()
    } else {
      persist([
        ...comments,
        { ...comment, status: 'queued', queuedAt: new Date().toISOString() },
      ])
    }
    flash(`⚡ ${wf.name} sent to agent`)
  }

  // Re-attach an orphaned comment: arm the mode, then the next text selection
  // offers a "Re-attach" pill (same affordance as commenting). The comment gets
  // the new anchor AND the new quote (so future re-anchor passes track the new
  // text); the original quote is kept as provenance.
  const startReattach = (c) => {
    setTab('comments')
    setActiveId(c.id)
    setReattachId(c.id)
    setSelection(null)
    focusDoc()
    flash('Select the text this comment should attach to')
  }

  const reattachTo = (s) => {
    const id = reattachId
    if (!id || !s) return
    setReattachId(null)
    pendingCaret.current = { start: s.start, end: s.end }
    setActiveId(id)
    window.getSelection()?.removeAllRanges()
    setSelection(null)
    persist(
      comments.map((x) => {
        if (x.id !== id) return x
        const { orphaned, orphanedAt, ...rest } = x
        return {
          ...rest,
          anchor: { start: s.start, end: s.end },
          quote: s.quote,
          originalQuote: x.originalQuote ?? x.quote,
          reattachedAt: new Date().toISOString(),
        }
      }),
    )
  }

  // Esc backs out of re-attach mode.
  useEffect(() => {
    if (!reattachId) return
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        setReattachId(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [reattachId])

  // Two-tier comments: "send now" queues a comment for the agent; the dispatch
  // loop flips queued → working → done. `queuedAt` keeps the order.
  const setCommentStatus = (c, status) => {
    // Stale-content rule: if the agent's edits are staged, apply them first so a
    // "send now" dispatches against the current file (re-anchored), then queue.
    if (status === 'queued' && pendingContentRef.current != null) {
      queueAfterApplyRef.current = c.id
      applyUpdates()
      return
    }
    persist(
      comments.map((x) =>
        x.id === c.id
          ? { ...x, status, queuedAt: status === 'queued' ? new Date().toISOString() : undefined }
          : x,
      ),
    )
  }

  // Click on highlighted text → activate that comment (like Google Docs).
  const onDocClick = (e) => {
    if (changesView) return // diff rendering — offsets don't map to comments
    // The doc is contentEditable (for caret nav), which swallows link clicks —
    // restore them by opening in a NEW tab. (Same-tab nav would drop the
    // liveness connection and end the review.) In-page (#) anchors fall through.
    const link = e.target.closest?.('a')
    if (link) {
      const href = link.getAttribute('href') || ''
      if (href && !href.startsWith('#')) {
        e.preventDefault()
        window.open(link.href, '_blank', 'noopener,noreferrer')
      }
      return
    }
    if (!window.getSelection()?.isCollapsed) return // a drag-selection, not a click
    const off = offsetFromPoint(docRef.current, e.clientX, e.clientY)
    if (off == null) return
    const hit = comments
      .filter((c) => !c.resolved && !c.orphaned && off >= c.anchor.start && off < c.anchor.end)
      .sort((a, b) => a.anchor.end - a.anchor.start - (b.anchor.end - b.anchor.start))[0]
    if (hit) return activateComment(hit)
    const hitHl = agentHl
      .filter((h) => h.anchor && off >= h.anchor.start && off < h.anchor.end)
      .sort((a, b) => a.anchor.end - a.anchor.start - (b.anchor.end - b.anchor.start))[0]
    if (hitHl) activateHighlight(hitHl)
  }

  const openFile = (p) => {
    pipWindowRef.current?.close()
    setPathParam(p)
    setFilePath(p)
    setComments([])
    setHighlights([])
    setNotes('')
    setActiveId(null)
    setDraft(null)
    setReattachId(null)
    setWfPicker(null)
    setChangesOpen(false)
    setChangesView(null)
    setTab('comments')
    pendingContentRef.current = null
    reanchorRef.current = false
    queueAfterApplyRef.current = null
    setPendingCount(0)
  }

  const done = async () => {
    pipWindowRef.current?.close()
    audioRef.current?.pause()
    // Flush any pending notes edit before we tear down.
    clearTimeout(notesTimer.current)
    try {
      await writeDoc()
      await markDone(filePath)
    } catch {
      /* the MCP server may already be tearing down; proceed to the end screen */
    }
    setFinished(true)
    setTimeout(() => window.close(), 150) // best-effort; no-op for non-script tabs
  }

  if (finished) {
    const open = comments.filter((c) => !c.resolved).length
    return (
      <div className="finished">
        <div className="finished-card">
          <div className="finished-check">✓</div>
          <h1>Review complete</h1>
          <p>
            {open === 0
              ? 'No open comments — your feedback was saved.'
              : `${open} comment${open === 1 ? '' : 's'} saved.`}
          </p>
          <p className="finished-hint">You can close this tab and return to your terminal.</p>
        </div>
      </div>
    )
  }

  if (loading) return <div className="status">Loading…</div>
  if (error) return <div className="status error">{error}</div>

  // No file chosen → folder picker (CLI launched on a directory).
  if (!filePath) {
    return <FilePicker root={listing?.root} files={listing?.files || []} onPick={openFile} />
  }

  const openCount = comments.filter((c) => !c.resolved).length
  const resolvedCount = comments.length - openCount

  // Position in the agent queue (1-based). The "working" one is being handled now.
  const queueList = comments
    .filter((c) => c.status === 'queued' || c.status === 'working')
    .sort((a, b) => (a.queuedAt || a.createdAt || '').localeCompare(b.queuedAt || b.createdAt || ''))
  const queuePos = new Map(
    queueList.map((c, i) => [c.id, { n: i + 1, total: queueList.length, working: c.status === 'working' }]),
  )

  return (
    <div className="layout">
      <header className="topbar">
        <button className="back" onClick={() => openFile('')} title="Back to file list">
          ←
        </button>
        <span className="filename" title={filePath}>
          {filePath.split('/').pop()}
        </span>
        <div className="topbar-spacer" />
        {pendingCount > 0 && (
          <button
            className="updates-btn"
            onClick={applyUpdates}
            title="The agent edited the document — apply the changes now"
          >
            ⟳ Apply {pendingCount} update{pendingCount === 1 ? '' : 's'}
          </button>
        )}
        {agentBacked && !changesView && (
          <button
            className="ghost"
            onClick={openChangesMenu}
            title="Show what the agent changed this session"
          >
            ↺ Changes
          </button>
        )}
        {tab === 'comments' && resolvedCount > 0 && (
          <button
            className="ghost"
            onClick={() => setShowResolved((v) => !v)}
            title="Toggle resolved comments"
          >
            {showResolved ? 'Hide' : 'Show'} resolved ({resolvedCount})
          </button>
        )}
        <button className="primary" onClick={done}>
          Done reviewing
        </button>
      </header>

      <main className="canvas">
        <article
          className="doc"
          ref={docRef}
          contentEditable
          suppressContentEditableWarning
          spellCheck={false}
          role="textbox"
          aria-readonly="true"
          aria-label="Document — arrow keys to navigate, ⇧ to select, type to suggest an edit"
          onMouseDown={commitTyping}
          onClick={onDocClick}
          onPaste={(e) => e.preventDefault()}
          onCut={(e) => e.preventDefault()}
          onDrop={(e) => e.preventDefault()}
          onDragStart={(e) => e.preventDefault()}
        >
          {changesView ? (
            <DiffView before={changesView.fromContent} after={changesView.toContent} />
          ) : (
            <Markdown remarkPlugins={[remarkGfm]}>{content}</Markdown>
          )}
        </article>

        <div className="panel" ref={panelRef}>
          {changesView && (
            <div className="changes-banner">
              <div className="changes-banner-title">
                Viewing changes — <strong>{changesView.label}</strong>
              </div>
              <p className="changes-banner-hint">
                Removed blocks are struck red, added blocks green. Commenting is paused
                while viewing changes.
              </p>
              <div className="changes-banner-actions">
                <button className="ghost" onClick={exitChangesView}>
                  Hide changes
                </button>
                <button className="primary" onClick={revertChangesView}>
                  ↺ Revert this change
                </button>
              </div>
            </div>
          )}
          <div
            className="panel-tabs"
            role="tablist"
            ref={tabsRef}
            style={{ display: changesView ? 'none' : undefined }}
          >
            <button
              role="tab"
              className={`panel-tab${tab === 'comments' ? ' active' : ''}`}
              onClick={() => setTab('comments')}
            >
              Comments{openCount > 0 && <span className="tab-count">{openCount}</span>}
            </button>
            <button
              role="tab"
              className={`panel-tab${tab === 'notes' ? ' active' : ''}`}
              onClick={() => setTab('notes')}
            >
              Notes
            </button>
            <span className="panel-tabs-spacer" />
            {tab === 'notes' && (
              <span className="save-state">{saving ? 'Saving…' : 'Saved'}</span>
            )}
            {tab === 'notes' && pipSupported && !poppedOut && (
              <button
                className="pip-btn"
                title="Pop notes into a floating window (stays on top across tabs)"
                onClick={popOutNotes}
              >
                ⇱
              </button>
            )}
            <kbd className="switch-hint" title="Toggle Comments / Notes">
              ⌘⇧.
            </kbd>
          </div>

          {tab === 'comments' &&
            !changesView &&
            (comments.length === 0 && agentHl.length === 0 && !draft ? (
              <div className="gutter-empty">
                <p className="empty-title">No comments yet</p>
                <p className="empty-sub">
                  <strong>Type or delete</strong> right in the document to suggest an edit — it
                  shows up inline with a card here. Or select text and press <kbd>⌘⇧M</kbd> to
                  leave a comment.
                </p>
              </div>
            ) : (
              <CommentGutter
                docRef={docRef}
                comments={comments}
                draft={draft}
                activeId={activeId}
                hoveredId={hoveredId}
                showResolved={showResolved}
                contentVersion={content}
                agentBacked={agentBacked}
                agents={agents}
                draftAgentId={draftAgentId}
                onDraftAgentChange={setDraftAgentId}
                queuePos={queuePos}
                reattachId={reattachId}
                editReady={pendingCount > 0}
                agentHighlights={agentHl}
                onActivateHighlight={activateHighlight}
                onDismissHighlight={dismissHighlight}
                onClearHighlights={clearHighlights}
                onActivate={activateComment}
                onHover={setHoveredId}
                onResolve={resolveComment}
                onAccept={acceptSuggestion}
                onReject={rejectSuggestion}
                onDelete={deleteComment}
                onSetStatus={setCommentStatus}
                onEdit={editComment}
                onReattach={startReattach}
                onCancelReattach={() => setReattachId(null)}
                onSaveDraft={saveDraft}
                onCancelDraft={() => setDraft(null)}
              />
            ))}

          <div
            className="notes-host"
            style={{ display: tab === 'notes' && !changesView ? 'block' : 'none' }}
          >
            {poppedOut ? (
              <div className="notes-poppedout">
                <p>Notes are open in a floating window ↗</p>
                <button className="ghost" onClick={() => pipWindowRef.current?.close()}>
                  Bring back
                </button>
              </div>
            ) : (
              <NotesEditor
                key={`${filePath}:${notesKey}`}
                value={notes}
                onChange={onNotesChange}
                active={tab === 'notes'}
              />
            )}
          </div>
        </div>
      </main>

      {changesOpen && (
        <ChangesMenu
          snapshots={snapshots}
          onView={viewChangeSet}
          onClose={() => setChangesOpen(false)}
        />
      )}
      {wfPicker && (
        <WorkflowPicker
          workflows={config.workflows}
          agents={agents}
          agentBacked={agentBacked}
          scopeLabel={
            wfPicker.selection
              ? `“${
                  wfPicker.selection.quote.length > 60
                    ? wfPicker.selection.quote.slice(0, 59) + '…'
                    : wfPicker.selection.quote
                }”`
              : 'Whole document'
          }
          onRun={runWorkflow}
          onClose={() => {
            const { selection: sel, caret } = wfPicker
            setWfPicker(null)
            if (sel) focusDocAt(sel.start, sel.end)
            else if (caret != null) focusDocAt(caret)
            else focusDoc()
          }}
        />
      )}
      {selection && !draft && !wfPicker && tab === 'comments' && (
        <SelectionToolbar
          rect={selection.rect}
          reattach={!!reattachId}
          onComment={() => (reattachId ? reattachTo(selection) : startComment(selection))}
          onSuggest={() => startSuggestion(selection)}
        />
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
