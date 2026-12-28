import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { controller, setThreeColumns, ui } from '../../src/renderer/src/app/ui'

// A window with no room for a third column shows the info over the room. A group in common, «대화에서 보기» in the viewer or a notification opened the
// room — and the info stayed over it: nothing seemed to happen.
const open = (three: boolean): void => { setThreeColumns(three); controller.setRight(null); controller.openChat('first'); controller.setRight('info') }

test('a room opened from the info lying over it is seen', () => {
  open(false); controller.openChat('second')
  assert.deepEqual([ui().chatId, ui().right], ['second', null])
})
test('so is a message of the same room, and one a notification brings', () => {
  open(false); controller.openChatAt('me', 'first', 'm1'); assert.equal(ui().right, null)
  open(false); controller.openChatFromNotification('first'); assert.equal(ui().right, null)
  open(false); controller.openPersonInfo('someone'); controller.openChat('first'); assert.deepEqual([ui().right, ui().person], [null, null])
})
test('beside the room the info stays, as before', () => {
  open(true); controller.openChat('second'); assert.equal(ui().right, 'info')
  open(true); controller.openChatAt('me', 'first', 'm1'); assert.equal(ui().right, 'info')
  controller.uncover(); assert.equal(ui().right, 'info')
  setThreeColumns(false)
})
test('the room\'s search opened from a profile is still there', () => {
  open(false); controller.openChatSearch('second'); assert.deepEqual([ui().chatId, ui().right], ['second', 'search'])
  open(false); controller.openChatSearch('first'); assert.equal(ui().right, 'search')
})
test('the comments over the channel go when their post is gone to', () => {
  assert.match(readFileSync('src/renderer/src/channels/channel-comments-panel.tsx', 'utf8'), /scrollIntoView\(\{ block: 'center', behavior: 'smooth' \}\); controller\.uncover\(\) \}\}/)
})
