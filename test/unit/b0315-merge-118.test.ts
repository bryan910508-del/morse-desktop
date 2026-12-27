import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// The March merge (review 12-23): what a line-by-line merge lost without a word, each found by hand there.
test('M118-1 every window call is answered in one place: Electron refuses a second handler for a name, and the app would not start', () => {
  const names = [...readFileSync('src/main/index.ts', 'utf8').matchAll(/\bhandle\('([a-z0-9-]+)'/g)].map(found => found[1]!)
  assert.ok(names.length > 300)
  assert.deepEqual(names.filter((name, index) => names.indexOf(name) !== index), [])
})
test('M118-2 the chat viewer draws a photo once', () => {
  const viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8')
  assert.equal(viewer.match(/<ZoomImage ref=/g)?.length, 1)
})
