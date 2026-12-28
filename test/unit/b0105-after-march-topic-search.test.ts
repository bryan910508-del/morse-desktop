// Carried from the line after March (tests of 51756be5).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// F3 (gaps-78 F3): the chat's search found messages of every topic in a forum group; iOS searches the chosen topic only
// (ChatRoomView+Search.swift:14 topicFilterCategoryId). Now the search reads the topic chosen when it starts, and a message of
// another topic is not a result (the shared media lists stay the whole room's).
test('D86b-F3 the chat search keeps to the chosen forum topic', async () => {
  const search = readFileSync('src/main/accounts/message-search.ts', 'utf8')
  assert.match(search, /export function chatSearchSpace\(dialog: ReadDialog, topic: string \| null = null\): SearchSpace \{/)
  assert.match(search, /const message = decodeMessage\(doc, dialog\), forum = dialog\.summary\.forum\n\s+return message && topic && forum && !inCategory\(message, forum, topic\) \? null : message/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /const room = \{ \.\.\.dialog \}, topic = dialog\.summary\.forum \? dialog\.summary\.forumSelected \?\? null : null\n\s+const search = new MessageSearch\(id, room, query, this\.reader, [^\n]*messageId => this\.hiddenMessages\.has\(chatId, messageId\), chatSearchSpace\(room, topic\)\)/)
})
