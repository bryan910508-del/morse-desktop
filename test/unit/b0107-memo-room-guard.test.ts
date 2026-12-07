import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { decodeDialog, documents, ownMemoRoom, type FirestoreDocument } from '../../src/main/network/firestore-values'

// Review 12-02 21:1x (backlog #176, P1 — the app's own layer): the server took chats/memo_{uid} made first by someone else as
// a room of two ([A, B]) — closed by the 12-08 server release, the rooms already there cleaned after a production check.
// Saved Messages is the room chats/memo_{me} whose members are exactly [me]; any other memo_ room is not shown as Saved
// Messages, not opened as a 1:1, not listed, and no note goes into it (a note sent there would reach the other person).
// tdesktop has no such room — its Saved Messages is the self peer — so this is Morse's own guard.
const s = (stringValue: string) => ({ stringValue })
const room = (id: string, members: string[]): FirestoreDocument => ({ name: `${documents}/chats/${id}`, updateTime: { seconds: '5', nanos: 0 }, createTime: { seconds: '1', nanos: 0 },
  fields: { type: s('direct'), participantUids: { arrayValue: { values: members.map(s) } }, participantInfo: { mapValue: { fields: {} } } } } as unknown as FirestoreDocument)

test('G-1 Saved Messages is memo_{me} with me alone', () => {
  assert.equal(ownMemoRoom(room('memo_me', ['me']), 'me'), true)
  assert.equal(ownMemoRoom(room('memo_me', ['me', 'them']), 'me'), false, 'memo_{me} someone else made for two')
  assert.equal(ownMemoRoom(room('memo_them', ['them', 'me']), 'me'), false, 'another account\'s memo_ room')
  assert.equal(ownMemoRoom(room('memo_me', []), 'me'), false)
})

test('G-2 any other memo_ room is left out of the list (read as a document this build cannot read)', () => {
  assert.doesNotThrow(() => decodeDialog(room('memo_me', ['me']), 'me'))
  assert.throws(() => decodeDialog(room('memo_me', ['me', 'them']), 'me'))
  assert.throws(() => decodeDialog(room('memo_them', ['them', 'me']), 'me'))
  assert.doesNotThrow(() => decodeDialog(room('direct_me_them', ['me', 'them']), 'me'), 'an ordinary 1:1 as before')
})

test('G-3 the server\'s «prepare» answer is read back: no note goes into a memo room that is not me alone', () => {
  const tools = readFileSync('src/main/api/account-tools.ts', 'utf8')
  assert.match(tools, /const room = await this\.read\(\(reader, signal\) => reader\.getDocument\(`\$\{documents\}\/chats\/\$\{chatId\}`, signal\)\)/)
  assert.match(tools, /if \(!room \|\| !ownMemoRoom\(room, this\.uid\)\) throw new Error\(tr\('내 메모를 준비하지 못했습니다\.'\)\)/)
})
