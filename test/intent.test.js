// Claim-at-birth intents + duplicate-review guard (pure parts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { intentKeyFor, matchIntent, foreignSessionFor } from '../lib/hooks.js'

const FILE = '/Users/dev/projects/gloss/samples/playground/getting-started.md'

test('intentKeyFor is stable, filesystem-safe, and file-specific', () => {
  assert.equal(intentKeyFor(FILE), intentKeyFor(FILE))
  assert.match(intentKeyFor(FILE), /^intent-[A-Za-z0-9_-]+\.json$/)
  assert.notEqual(intentKeyFor(FILE), intentKeyFor('/other/file.md'))
})

test('matchIntent returns the session id for a fresh, matching intent', () => {
  const intent = { sessionId: 'sess-1', file: FILE, ts: 1000 }
  assert.equal(matchIntent(intent, { file: FILE, now: 2000 }), 'sess-1')
})

test('matchIntent rejects wrong file, stale ts, and missing fields', () => {
  const base = { sessionId: 'sess-1', file: FILE, ts: 1000 }
  assert.equal(matchIntent({ ...base, file: '/other.md' }, { file: FILE, now: 2000 }), null)
  assert.equal(matchIntent(base, { file: FILE, now: 1000 + 120001 }), null)
  assert.equal(matchIntent({ ...base, sessionId: null }, { file: FILE, now: 2000 }), null)
  assert.equal(matchIntent({ ...base, ts: undefined }, { file: FILE, now: 2000 }), null)
  assert.equal(matchIntent(null, { file: FILE, now: 2000 }), null)
})

test('a tail-colliding key cannot mis-claim: content check rejects it', () => {
  // Two different absolute paths ending identically produce the same lookup
  // key — matchIntent must still refuse the wrong file's intent.
  const a = '/checkout-a/' + 'x'.repeat(80) + '/doc.md'
  const b = '/checkout-b/' + 'x'.repeat(80) + '/doc.md'
  assert.equal(intentKeyFor(a), intentKeyFor(b))
  const intent = { sessionId: 'sess-1', file: a, ts: 1000 }
  assert.equal(matchIntent(intent, { file: b, now: 2000 }), null)
})

test('foreignSessionFor finds an open blob for the file owned by another pid', () => {
  const sessions = [
    { status: 'open', file: '/other.md', pid: 111 },
    { status: 'closed', file: FILE, pid: 111 },
    { status: 'open', file: FILE, pid: 111 },
    null,
  ]
  assert.equal(foreignSessionFor(sessions, { file: FILE, pid: 222 }), sessions[2])
})

test('foreignSessionFor ignores blobs owned by this process', () => {
  const sessions = [{ status: 'open', file: FILE, pid: 222 }]
  assert.equal(foreignSessionFor(sessions, { file: FILE, pid: 222 }), null)
})
