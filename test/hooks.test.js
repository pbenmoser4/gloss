import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  claimSession,
  editedFileFromPayload,
  pickLiveSession,
  sessionsForEditedFile,
  upsertHook,
} from '../lib/hooks.js'

const sess = (over) => ({ id: 'i', status: 'open', agentBacked: true, cwd: '/work', file: '/work/a.md', ...over })

test('pickLiveSession falls back to an unclaimed session matching cwd', () => {
  const sessions = [sess({ id: 'hit' })]
  assert.equal(pickLiveSession(sessions, { cwd: '/work' }).id, 'hit')
})

test('pickLiveSession ignores closed, non-agent, wrong-cwd, and null entries', () => {
  const sessions = [
    null,
    sess({ id: 'closed', status: 'done' }),
    sess({ id: 'cli', agentBacked: false }),
    sess({ id: 'elsewhere', cwd: '/other' }),
  ]
  assert.equal(pickLiveSession(sessions, { cwd: '/work' }), null)
})

test('pickLiveSession prefers an exact session_id match over cwd', () => {
  const sessions = [
    sess({ id: 'unclaimed' }),
    sess({ id: 'mine', sessionId: 'S2', file: '/work/b.md' }),
  ]
  assert.equal(pickLiveSession(sessions, { cwd: '/work', sessionId: 'S2' }).id, 'mine')
})

test('pickLiveSession never matches a blob claimed by a different session', () => {
  // Two reviews in one cwd, each owned by its own session → stop independently.
  const sessions = [sess({ id: 'theirs', sessionId: 'OTHER' })]
  // My turn (session S1) has no blob of its own and theirs is claimed → no match.
  assert.equal(pickLiveSession(sessions, { cwd: '/work', sessionId: 'S1' }), null)
})

test('pickLiveSession without a session_id behaves like the cwd v1 (unclaimed only)', () => {
  const sessions = [sess({ id: 'claimed', sessionId: 'X' }), sess({ id: 'free' })]
  assert.equal(pickLiveSession(sessions, { cwd: '/work' }).id, 'free')
})

test('claimSession targets the open session reviewing this file in this cwd', () => {
  const sessions = [
    sess({ id: 'a', file: '/work/a.md' }),
    sess({ id: 'b', file: '/work/b.md' }),
  ]
  assert.equal(claimSession(sessions, { cwd: '/work', file: '/work/b.md' }).id, 'b')
})

test('claimSession returns null for a missing file or a non-matching cwd', () => {
  const sessions = [sess({ id: 'a', file: '/work/a.md' })]
  assert.equal(claimSession(sessions, { cwd: '/work', file: null }), null)
  assert.equal(claimSession(sessions, { cwd: '/elsewhere', file: '/work/a.md' }), null)
})

test('sessionsForEditedFile matches by absolute file path, not cwd', () => {
  const sessions = [
    sess({ id: 'a', file: '/work/a.md' }),
    sess({ id: 'b', file: '/work/b.md' }),
  ]
  const got = sessionsForEditedFile(sessions, '/work/b.md')
  assert.deepEqual(got.map((s) => s.id), ['b'])
})

test('sessionsForEditedFile skips closed / non-agent sessions and a null editedFile', () => {
  const sessions = [
    sess({ id: 'closed', status: 'done', file: '/work/a.md' }),
    sess({ id: 'cli', agentBacked: false, file: '/work/a.md' }),
  ]
  assert.deepEqual(sessionsForEditedFile(sessions, '/work/a.md'), [])
  assert.deepEqual(sessionsForEditedFile(sessions, null), [])
})

test('editedFileFromPayload reads file_path, notebook_path, or null', () => {
  assert.equal(editedFileFromPayload({ tool_input: { file_path: '/x.md' } }), '/x.md')
  assert.equal(editedFileFromPayload({ tool_input: { notebook_path: '/n.ipynb' } }), '/n.ipynb')
  assert.equal(editedFileFromPayload({ tool_input: {} }), null)
  assert.equal(editedFileFromPayload({}), null)
})

test('upsertHook adds a hook with its matcher and reports added', () => {
  const { settings, added } = upsertHook(
    {},
    { event: 'PostToolUse', command: 'node /p/gloss.js hook edit', marker: 'hook edit', matcher: 'Edit|Write' },
  )
  assert.equal(added, true)
  const group = settings.hooks.PostToolUse[0]
  assert.equal(group.matcher, 'Edit|Write')
  assert.equal(group.hooks[0].command, 'node /p/gloss.js hook edit')
})

test('upsertHook is idempotent on the marker and does not duplicate', () => {
  const first = upsertHook({}, { event: 'Stop', command: 'node /a/gloss.js hook stop', marker: 'hook stop' })
  // A different absolute path but the same marker → recognized as already present.
  const second = upsertHook(first.settings, {
    event: 'Stop',
    command: 'node /DIFFERENT/gloss.js hook stop',
    marker: 'hook stop',
  })
  assert.equal(second.added, false)
  assert.equal(second.settings.hooks.Stop.length, 1)
})

test('upsertHook preserves unrelated existing hooks and does not mutate input', () => {
  const existing = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'other tool' }] }] } }
  const snapshot = structuredClone(existing)
  const { settings } = upsertHook(existing, {
    event: 'Stop',
    command: 'node /p/gloss.js hook stop',
    marker: 'hook stop',
  })
  assert.equal(settings.hooks.Stop.length, 2) // kept the foreign one, added ours
  assert.deepEqual(existing, snapshot) // input untouched
})
