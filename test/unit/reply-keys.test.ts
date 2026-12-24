import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { replyStep } from '../../src/shared/reply-step'

// P2 gaps-4 #3 (review 11-28 13:0x 3): Ctrl+↑/↓ does not reply to the message before or after, where tdesktop's field does
// (history_widget.cpp:6768-6792 — on macOS Cmd, and not while the field has text, where Cmd+↑/↓ moves in it): with no reply
// ↑ replies to the last message; with one, ↑/↓ move it a message back or on, and past the last one the reply goes
// (replyToPreviousMessage :9373-9416, replyToNextMessage :9418-9451); not while editing.

test('the step: ↑ from none is the last; ↑/↓ move by one; past the last the reply goes; nothing before the first', () => {
  const ids = ['a', 'b', 'c']
  assert.equal(replyStep(ids, null, -1), 'c')
  assert.equal(replyStep(ids, null, 1), null)
  assert.equal(replyStep(ids, 'c', -1), 'b')
  assert.equal(replyStep(ids, 'b', 1), 'c')
  assert.equal(replyStep(ids, 'c', 1), 'clear')
  assert.equal(replyStep(ids, 'a', -1), null)
  // A reply to a message not loaded here: ↑ starts from the last, as tdesktop's findLastDisplayed.
  assert.equal(replyStep(ids, 'zz', -1), 'c')
  assert.equal(replyStep([], null, -1), null)
})

test('the field: Ctrl+↑/↓ (⌘ on macOS, not over text there), not while editing; the history replies and shows the message', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /else if \(replyStepKey\(event\.nativeEvent, platform, value\) && !editing && onReplyStep\?\.\(event\.key === 'ArrowUp' \? -1 : 1\)\) event\.preventDefault\(\)/)
  const history = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(history, /const step = replyStep\(replyable\.map\(message => message\.id\), reply\.selection\?\.messageId \?\? null, direction\)/)
  assert.match(history, /if \(step === 'clear'\) \{ void window\.morse\.cancelReply\(accountUid, chatId, reply\.selection!\.selectionId\)/)
})
