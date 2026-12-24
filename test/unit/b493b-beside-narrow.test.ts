import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Review 12-22 21:2x ①: a round video's reply beside it is hidden, not cut short, where the room beside the video is
// under 40 px — one rule for the three apps (iOS 089daa69e MorseChatStandaloneReplyHeader.swift: minimumWidth 40,
// «narrower than this there is no room for a name, so none is drawn»). The block beside is as wide as that room and
// asks its own width; under 40 nothing in it is drawn, and its empty part never takes a click from the chat.
const css = readFileSync('src/renderer/src/styles/history.css', 'utf8')

test('the block beside is the room beside the video, a container of its own width', () => {
  assert.match(css, /\.bubble-beside \{ position: absolute; z-index: 1; top: 8px; left: calc\(100% \+ 6px\); container-type: inline-size; display: grid; gap: 2px; justify-items: start; align-content: start; width: calc\(100cqw - 100% - 6px\); pointer-events: none \}/)
  assert.match(css, /\.history-message:not\(\.own\):has\(> \.history-photo\) \.bubble-beside \{ width: calc\(100cqw - 100% - 6px - var\(--msg-photo-skip\)\) \}/)
  assert.match(css, /\.bubble-beside > \* \{ pointer-events: auto; max-width: 100% \}/)
  assert.doesNotMatch(css, /\.bubble-beside \{[^}]*max-width: calc/, 'no longer a cap: the room itself')
})

test('under 40 px of room nothing beside is drawn, as iOS hides it', () => {
  // Above the quote's own `.bubble-quote { display: grid }`, which comes later in the file at the same weight.
  assert.match(css, /@container \(max-width: 39\.98px\) \{ \.history-message \.bubble-beside > \* \{ display: none \} \}/)
})
