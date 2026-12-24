import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { decodeDialog, documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { directRoomConflict } from '../../src/main/messaging/direct-chat-pair'
import { directChatId } from '../../src/main/messaging/direct-chat-id'
import { groupCreateRequest } from '../../src/shared/group-create'
import { systemNoticeUid } from '../../src/shared/system-notices'

// Review 12-02 21:5x (backlog #176, P1 — the app's own layer, widened: the server found two more of the kind, closed by the
// 12-08 server release): ② the official notice room is chats/system_{me} of type system with exactly {me, the official
// account}; a system_ room of any other shape is left out; ③ a first message to a person goes into directChatId(me, them)
// only when a room there is exactly the two of them — a readable room under that id with anyone else takes no message
// (an error, never written quietly into someone else's room); ① a new group's id is a UUID (renderer group-boxes.tsx:39,
// main group-create.ts:16 → chat-background.ts:31-33), so it can never take memo_ · system_ · channel_discuss_ · direct_.
const s = (stringValue: string) => ({ stringValue })
const room = (id: string, type: string, members: string[]): FirestoreDocument => ({ name: `${documents}/chats/${id}`, updateTime: { seconds: '5', nanos: 0 }, createTime: { seconds: '1', nanos: 0 },
  fields: { type: s(type), participantUids: { arrayValue: { values: members.map(s) } }, participantInfo: { mapValue: { fields: {} } } } } as unknown as FirestoreDocument)

test('S-1 ② a system_ room shows only as the official notice room of type system with me and the official account', () => {
  assert.doesNotThrow(() => decodeDialog(room('system_me', 'system', ['me', systemNoticeUid]), 'me'))
  assert.throws(() => decodeDialog(room('system_me', 'direct', ['me', systemNoticeUid]), 'me'), 'not of type system')
  assert.throws(() => decodeDialog(room('system_me', 'direct', ['me', 'them']), 'me'), 'someone else\'s room under my notice id')
  assert.throws(() => decodeDialog(room('system_me', 'group', ['me', 'them', systemNoticeUid]), 'me'))
})

test('S-2 ③ the room under directChatId is the pair\'s only when it is exactly the two of us', () => {
  const id = directChatId('me', 'peer')
  assert.equal(directRoomConflict(null, 'me', 'peer'), false, 'no room yet: the first message makes it')
  assert.equal(directRoomConflict(room(id, 'direct', ['me', 'peer']), 'me', 'peer'), false)
  assert.equal(directRoomConflict(room(id, 'direct', ['me', 'attacker']), 'me', 'peer'), true)
  assert.equal(directRoomConflict(room(id, 'direct', ['me']), 'me', 'peer'), true)
  assert.equal(directRoomConflict(room(id, 'direct', ['me', 'peer', 'x']), 'me', 'peer'), true)
  assert.equal(directRoomConflict(room(id, 'group', ['me', 'peer']), 'me', 'peer'), true, 'not a 1:1')
})

test('S-3 ③ wiring: the first message reads the room under that id before it makes it', () => {
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  assert.match(outbox, /if \(directRoomConflict\(await this\.directRoomDocument\(directId\), this\.uid, peer\.uid\)\) throw new Error\(tr\('이 사람과의 대화를 열 수 없어요\. 잠시 뒤 다시 시도해 주세요\.'\)\)/)
  assert.match(outbox, /chatId = await this\.store<string>\(\{ kind: 'direct-open', chatId: directId,/)
})

test('S-4 ① a new group\'s id cannot take a reserved form (a UUID only — already so)', () => {
  for (const chatId of ['memo_me', 'system_me', 'channel_discuss_x', `direct_${'a'.repeat(32)}`])
    assert.throws(() => groupCreateRequest({ chatId, name: 'g', participantUids: ['a'] }), chatId)
  assert.equal(groupCreateRequest({ chatId: '0f8fad5b-d9cb-469f-a165-70867728950e', name: 'g', participantUids: ['a'] }).chatId, '0f8fad5b-d9cb-469f-a165-70867728950e')
})
