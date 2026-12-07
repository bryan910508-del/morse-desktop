import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-4 #5 (review 11-28 13:0x 3): the media viewer shows who sent it and when as plain text, where tdesktop's viewer
// goes to the message in its chat from there and from its menu («Show in chat», media_view_overlay_widget.cpp:2255-2259 ·
// toMessage). Here the sender and time are a button that closes the viewer and opens the chat at the message
// (controller.openChatAt — the way a notice opens one), for a message the server has.
test('the viewer’s sender and time open the chat at the message', () => {
  const viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8')
  assert.match(viewer, /<button type="button" className="media-viewer-meta" disabled=\{!message\.serverConfirmed\} title=\{tr\('대화에서 보기'\)\} aria-label=\{tr\('대화에서 보기'\)\}/)
  assert.match(viewer, /onClick=\{\(\) => \{ close\(\); controller\.openChatAt\(accountUid, chatId, message\.id\) \}\}/)
  const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')) as Record<string, string>
  const ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8')) as Record<string, string>
  assert.ok(en['대화에서 보기'] && ru['대화에서 보기'])
})
