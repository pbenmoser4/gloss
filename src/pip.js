// Helpers for the "pop out notes" floating window, built on the Document
// Picture-in-Picture API (Chromium 116+, incl. Arc). The window stays on top
// while you switch tabs/apps, so you can keep taking notes while chasing links.

export const pipSupported =
  typeof window !== 'undefined' && 'documentPictureInPicture' in window

// A looping, inaudible WAV (1s of true silence). Playing it gives the page an
// active media session, which is what unlocks the browser's automatic
// `enterpictureinpicture` action — the same trick that lets Spotify auto-pop its
// mini-player when you switch tabs. Built as a Blob so it's always valid.
export function createSilentAudio() {
  const sampleRate = 8000
  const numSamples = sampleRate // 1 second
  const buf = new ArrayBuffer(44 + numSamples * 2)
  const view = new DataView(buf)
  const str = (off, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i))
  }
  str(0, 'RIFF')
  view.setUint32(4, 36 + numSamples * 2, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM chunk size
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true) // byte rate
  view.setUint16(32, 2, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  str(36, 'data')
  view.setUint32(40, numSamples * 2, true)
  // sample data stays zero → silence
  const audio = new Audio(URL.createObjectURL(new Blob([buf], { type: 'audio/wav' })))
  audio.loop = true
  return audio
}

// Clone the app's stylesheets into the PiP document so the editor looks the same,
// plus a little base layout to fit the small window.
export function copyStylesTo(targetDoc) {
  for (const node of document.querySelectorAll('style, link[rel="stylesheet"]')) {
    targetDoc.head.appendChild(node.cloneNode(true))
  }
  const base = targetDoc.createElement('style')
  base.textContent = `
    html, body { margin: 0; height: 100%; background: #faf9f6; }
    .pip-root {
      height: 100%;
      box-sizing: border-box;
      padding: 0.85rem 1.1rem;
      font: 16px/1.65 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      color: #1f2328;
    }
    /* In the tiny window the editor should just fill it — not fixed/offset. */
    .pip-root .notes-editor { position: static; inset: auto; left: auto; width: auto; height: 100%; top: auto; padding-top: 0; }
    .pip-root .nt-placeholder { left: 1.1rem; right: 1.1rem; top: 0.85rem; }
  `
  targetDoc.head.appendChild(base)
}
