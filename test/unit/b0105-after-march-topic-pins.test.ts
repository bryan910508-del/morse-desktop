// Carried from the line after March (tests of 4f7d5ce4).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// F2 (gaps-78 F2): in a forum group the pinned bar showed the whole room's pins whatever topic was chosen; iOS's pins pass the
// room's own admission, the topic filter included (MorseChatPinnedMessagesModel.swift:23,61-64). Now a pin carries its message's
// topic and, while a topic is chosen, the bar keeps that topic's pins. #1186: one whose message is not known yet is in no bar.
test('D86b-F2 the pinned bar follows the chosen forum topic', () => {
  assert.match(readFileSync('src/shared/pinned-messages.ts', 'utf8'), /position: MessagePosition \| null\n\s+\/\/ Decide-86b F2[^\n]*\n\s+categoryId\?: string/)
  assert.match(readFileSync('src/main/accounts/pinned-messages.ts', 'utf8'), /\.\.\.\(status === 'ready' && message!\.categoryId \? \{ categoryId: message!\.categoryId \} : \{\}\)/)
  const bar = readFileSync('src/renderer/src/history/pinned-bar.tsx', 'utf8')
  assert.match(bar, /readyPins\(pinned, chatId\)\.filter\(item => !hidden\.has\(item\.id\) && \(!forum \|\| inCategory\(item, forum, selected\)\)\), \[pinned, chatId, hidden, forum, selected\]\)/)
})
