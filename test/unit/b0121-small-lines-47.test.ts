import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as search from '../../src/shared/dialog-search'
import { messageListPreview } from '../../src/shared/chat-list-preview'

// 1-21 rehearsal 47 (night order 12-20 23:3x ⑦): small lines a person feels, brought from the March line — each was written there with its own tests; here the rule itself.
const read = (path: string): string => readFileSync(`src/${path}`, 'utf8')

test('a search finds each of its words on its own, in any order, in the list and the contact boxes', () => {
  const match = (search as { wordsMatch?: (text: string, query: string) => boolean }).wordsMatch
  assert.equal(match?.('김민수 회사', '회사 민수'), true); assert.equal(match?.('김민수 회사', '회사 영희'), false); assert.equal(match?.('김민수', '  '), true)
  assert.equal(search.contactMatches({ displayName: 'Anna Petrova' }, 'petr an'), true)
  assert.match(read('renderer/src/dialogs/dialogs-widget.tsx'), /const matches = \(title: string\): boolean => wordsMatch\(title, query\)/)
})
test('a search shows the archive\'s chats after the others', () => {
  assert.match(read('renderer/src/dialogs/dialogs-widget.tsx'), /needle && dialog\.archived \? archivedFound : timedChats/)
})
test('several photos are «사진 N장» in the list line', () => {
  const photo = { name: 'a.jpg' }
  assert.match(messageListPreview({ kind: 'image', text: '', system: false, attachments: [photo, photo, photo] } as never), /3/)
})
test('a result held can be jumped to while the search still loads; a date picked while a page loads waits for it', () => {
  assert.match(read('main/accounts/message-search.ts'), /this\.value\.status !== 'ready' && this\.value\.status !== 'loading'/)
  assert.match(read('main/accounts/session.ts'), /await Promise\.race\(\[history\.idle\(\), new Promise\(resolve => setTimeout\(resolve, 5000\)\)\]\)/)
})
test('an inquiry room\'s header says the connection first; a message to go without a sound is marked in the scheduled list', () => {
  const panel = read('renderer/src/channels/channel-inquiry-panel.tsx')
  assert.match(panel, /connectionText \|\| tr\('연락처 정보'\)/); assert.match(panel, /connectionText \|\| tr\('채널 정보'\)/)
  assert.match(read('renderer/src/history/deferred-send.tsx'), /item\.silent && <BellOff/)
})
