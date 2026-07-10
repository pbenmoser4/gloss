// Two writers share the sidecar: the UI (whole-file writes from React state)
// and the review server (surgical patches: flipping a dispatched comment to
// done+resolved, appending agent highlights). A UI write from stale state
// would silently undo those patches — un-resolving a comment the agent just
// closed, or dropping a highlight added since the last poll.
//
// mergeSidecar reconciles a UI payload against the file's current contents
// just before writing:
//   - a comment the file shows as terminally advanced (done / resolved) is
//     never downgraded back to queued/working/saved
//   - highlights present in the file that the UI has NEVER seen are kept
//     (ones it has seen but omitted were dismissed on purpose)
export function mergeSidecar(payload, fileData, seenHighlightIds = new Set()) {
  const fileComments = new Map((fileData.comments || []).map((c) => [c.id, c]))
  const comments = (payload.comments || []).map((c) => {
    const f = fileComments.get(c.id)
    const fileAdvanced = f && (f.status === 'done' || f.resolved)
    const payloadAdvanced = c.status === 'done' || c.resolved
    return fileAdvanced && !payloadAdvanced ? f : c
  })

  const inPayload = new Set((payload.highlights || []).map((h) => h.id))
  const unseen = (fileData.highlights || []).filter(
    (h) => !inPayload.has(h.id) && !seenHighlightIds.has(h.id),
  )
  const highlights = [...(payload.highlights || []), ...unseen]

  return { ...payload, comments, highlights }
}
