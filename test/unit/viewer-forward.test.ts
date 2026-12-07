import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-4 #9 (review 11-28 13:0x 3): the media viewer cannot forward what it shows, where tdesktop's viewer forwards the
// message it is on (media_view_overlay_widget.cpp:2326-2330 «Forward», only when the message allows it). Here the viewer
// closes and the chat's own share box opens with that message, under the chat's forward rule (canForwardMessage). Delete
// stays with the chat (its delete box and rules live there) — not this change.
test('a forward button for a message that can be forwarded opens the share box with it', () => {
  const viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8')
  // #80 (0.241.57, review 12-06 22:2x): the chat's rule with its protection, as the chat's menu (2-04 pins the same).
  assert.match(viewer, /\{canForwardMessage\(message, copyProtected\) && <button className="media-viewer-button" aria-label=\{tr\('전달'\)\}/)
  assert.match(viewer, /onClick=\{\(\) => \{ close\(\); showShareBox\(accountUid, \[message\]\) \}\}/)
})
