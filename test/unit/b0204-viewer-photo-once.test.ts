import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// The 1-21 rejoin's merge into 2-04 (d96f7682, 12-23) left the chat viewer's photo in twice — once with the turn and flip of P2
// gaps-4 #8, once without — so a photo stood beside itself and the second one's zoom took the keys. Found in the March merge.
test('the chat viewer draws a photo once, with its turn and flip', () => {
  const viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8')
  assert.equal(viewer.match(/<ZoomImage ref=/g)?.length, 1)
  assert.match(viewer, /<ZoomImage ref=\{zoom\}[^\n]*\n\s+rotation=\{turn\.rotation\} flipX=\{turn\.flipX\} flipY=\{turn\.flipY\}(?: \/>|>\{!still && !sending && coming\}<\/ZoomImage>)/)
})
