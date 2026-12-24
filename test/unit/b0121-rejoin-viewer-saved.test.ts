import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Rejoin self-review 12-23: #509 kept «what this viewer saved» by the attachment's index alone, which was the whole key while
// the viewer showed one message. The rejoined viewer pages through the room (#59 (가)), so the next message's first
// attachment would say «폴더에서 보기» and open the file saved from the one before. The key is the message and its index.
test('what the viewer saved is known by the message and the attachment, as it pages', () => {
  const viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8')
  assert.match(viewer, /const savedKey = `\$\{message\.id\}:\$\{index\}`/)
  assert.match(viewer, /setSaved\(value => \(\{ \.\.\.value, \[savedKey\]: requestId \}\)\)/)
  assert.match(viewer, /savedHere: Boolean\(saved\[savedKey\]\)/)
  assert.match(viewer, /folder: \(\) => \{ if \(saved\[savedKey\]\) \{ showSavedMedia\(accountUid, saved\[savedKey\]\); return \}/)
  assert.doesNotMatch(viewer, /saved\[index\]/)
})
