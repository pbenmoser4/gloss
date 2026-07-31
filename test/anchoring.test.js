import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'

// anchoring.js reaches for bare `document` / `NodeFilter` globals, so stand up a
// DOM before importing it. The functions only touch the DOM when called, but we
// set the globals at load time to be safe.
const dom = new JSDOM('<!doctype html><html><body></body></html>')
global.document = dom.window.document
global.NodeFilter = dom.window.NodeFilter
global.Node = dom.window.Node

const { flattenText, rangeFromOffsets } = await import('../src/anchoring.js')
const { locateUnique } = await import('../src/reanchor.js')

// Build a document paragraph with an inline suggestion-insertion marker
// (.gloss-sugg-ins) sitting BEFORE the phrase we want to highlight. The marker
// holds proposed text as real DOM text, exactly like applySuggestionMarkers
// draws it — visible to textContent, invisible to flattenText.
function docWithMarkerBeforeQuote() {
  const el = document.createElement('div')
  const p = document.createElement('p')
  p.appendChild(document.createTextNode('Alpha beta gamma. '))
  const marker = document.createElement('span')
  marker.className = 'gloss-sugg-ins'
  marker.textContent = 'PROPOSED INSERTION TEXT '
  p.appendChild(marker)
  p.appendChild(document.createTextNode('More text here. The read is the reference. Delta epsilon.'))
  el.appendChild(p)
  return el
}

const QUOTE = 'The read is the reference.'

test('flattenText excludes marker text that textContent includes', () => {
  const el = docWithMarkerBeforeQuote()
  assert.ok(el.textContent.includes('PROPOSED INSERTION TEXT'))
  assert.ok(!flattenText(el).includes('PROPOSED INSERTION TEXT'))
})

test('highlight located against flattenText round-trips to the correct range (issue #44)', () => {
  const el = docWithMarkerBeforeQuote()
  // The fixed path: locate against the marker-excluded flattened text — the same
  // basis rangeFromOffsets paints against — so the painted range IS the quote.
  const anchor = locateUnique(flattenText(el), QUOTE)
  assert.ok(anchor, 'quote should be uniquely locatable in flattened text')
  const range = rangeFromOffsets(el, anchor.start, anchor.end)
  assert.equal(range.toString(), QUOTE)
})

test('locating against raw textContent drifts the highlight off its quote (the old bug)', () => {
  const el = docWithMarkerBeforeQuote()
  // The old path used el.textContent, whose offsets are shifted forward by the
  // marker length — so the SAME offsets, painted against the marker-excluded DOM,
  // no longer cover the quote. This is the drift issue #44 reported.
  const badAnchor = locateUnique(el.textContent, QUOTE)
  const badRange = rangeFromOffsets(el, badAnchor.start, badAnchor.end)
  assert.ok(
    badRange === null || badRange.toString() !== QUOTE,
    'stale textContent basis must not correctly cover the quote',
  )
})
