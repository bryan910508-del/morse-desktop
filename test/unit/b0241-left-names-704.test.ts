import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { decodeDialog, decodeMessage, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import { originalPreview, replyOriginal } from '../../src/main/accounts/reply-context'
import { chatSearchSpace } from '../../src/main/accounts/message-search'
import { RoomMedia } from '../../src/main/accounts/room-media'
import { AccountSession } from '../../src/main/accounts/session'

// #704 (contracts/704-left-member-names.md): the server keeps a group's name copies for its members alone, so every old message
// of a person who left said «참여자». The name is now their own: saved here, else their public profile, read once and kept.
const names = () => import('../../src/main/accounts/left-names')
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const root = 'projects/talky-a38c3/databases/(default)/documents'
const stamp = { seconds: '1791700000', nanos: 0 }
const text = (stringValue: string) => ({ stringValue })
const profile = (displayName: string, more: object = {}): FirestoreDocument => ({ name: `${root}/publicProfiles/x`, fields: { displayName: text(displayName), ...more } }) as never
const room = (members: Record<string, string>, more: Record<string, unknown> = {}, id = 'g1'): ReadDialog => decodeDialog({ name: `${root}/chats/${id}`, updateTime: stamp, createTime: stamp, fields: {
  type: text('group'), name: text('방'), participantUids: { arrayValue: { values: Object.keys(members).map(text) } }, lastMessage: text('안녕'), lastMessageType: text('text'), lastMessageAt: { timestampValue: stamp },
  lastSenderId: text('gone1'), participantInfo: { mapValue: { fields: Object.fromEntries(Object.entries(members).map(([uid, name]) => [uid, { mapValue: { fields: { displayName: text(name) } } }])) } }, ...more } } as never, 'me')
const message = (senderId: string, more: Record<string, unknown> = {}, id = 'g1'): FirestoreDocument => ({ name: `${root}/chats/${id}/messages/m1`, updateTime: stamp, createTime: stamp,
  fields: { senderId: text(senderId), type: text('text'), text: text('옛 글'), createdAt: { timestampValue: stamp }, ...more } }) as never
type Asked = { asked: string[]; leftNames: { known(uid: string): string; name(uid: string): string } }
const sessionWith = (known: Record<string, string>, saved: Record<string, string> = {}): AccountSession & Asked => {
  const asked: string[] = []
  return Object.assign(Object.create(AccountSession.prototype), { asked, profile: { uid: 'me' }, leftIn: new Map(), contacts: { personName: (uid: string) => saved[uid] ?? '', personOfficial: () => null },
    leftNames: { known: (uid: string) => known[uid] ?? '', name: (uid: string) => { asked.push(uid); return known[uid] ?? '' } } }) as never
}
const applied = (session: unknown, dialog: ReadDialog): ReadDialog => { (session as { applyNames(value: ReadDialog): void }).applyNames(dialog); return dialog }

test('a person who left: the same name on the message, a quote, a search, the room\'s media and a reaction', () => {
  const session = sessionWith({ gone1: '나간 이' }), dialog = applied(session, room({ me: '나', u2: '남은 이' }))
  const doc = message('gone1', { reactions: { mapValue: { fields: { '👍': { arrayValue: { values: [text('gone1')] } } } } } }), shown = decodeMessage(doc, dialog)!
  assert.equal(shown.senderName, '나간 이'); assert.equal(shown.reactions![0]!.users![0]!.name, '나간 이')
  assert.equal((originalPreview(replyOriginal(doc, dialog), dialog) as { senderName?: string }).senderName, '나간 이')
  assert.equal(chatSearchSpace(dialog).sender(shown), '나간 이')
  assert.equal((dialog.summary as { topSender?: string }).topSender, '나간 이', 'the row, by what is known')
  assert.match(readFileSync('src/main/accounts/room-media.ts', 'utf8'), /senderNameOf\(this\.dialog, message\.senderId\)/)
  assert.deepEqual([...new Set(session.asked)], ['gone1'], 'nobody the room holds is asked for')
  // Drawn again with the room's next snapshot, the name is there at once and nothing is asked for.
  session.asked.length = 0
  const next = applied(session, room({ me: '나', u2: '남은 이' }))
  assert.equal(decodeMessage(doc, next)!.senderName, '나간 이'); assert.deepEqual(session.asked, [])
  // Back in the room: the room's copy, as for any member.
  assert.equal(decodeMessage(doc, applied(session, room({ me: '나', gone1: '돌아온 이' })))!.senderName, '돌아온 이')
})
test('the order: saved here, then the profile, then the first letters of the id', () => {
  assert.equal(decodeMessage(message('gone1'), applied(sessionWith({ gone1: '프로필' }, { gone1: '저장한 이름' }), room({ me: '나' })))!.senderName, '저장한 이름')
  assert.equal(decodeMessage(message('gone1'), applied(sessionWith({}), room({ me: '나' })))!.senderName, '참여자(gone)')
  assert.equal(decodeMessage(message('u2'), applied(sessionWith({}), room({ me: '나', u2: '' })))!.senderName, '참여자(u2)', 'a member the room has no name for')
})
test('§5: the person behind a channel is never asked for, in its discussion room', () => {
  const discussion = { isChannelDiscussion: { booleanValue: true }, channelId: text('ch'), createdBy: text('op') }
  const session = sessionWith({ op: '사람 이름', gone1: '나간 이' }), dialog = applied(session, room({ me: '나' }, discussion, 'channel_discuss_ch'))
  assert.equal(decodeMessage(message('op', {}, 'channel_discuss_ch'), dialog)!.senderName, '방')
  assert.equal(decodeMessage(message('gone1', {}, 'channel_discuss_ch'), dialog)!.senderName, '나간 이')
  assert.deepEqual([...new Set(session.asked)], ['gone1'])
  // The room does not say who its channel is: nobody is asked for.
  const unknown = sessionWith({ op: '사람 이름' }), nameless = applied(unknown, room({ me: '나' }, {}, 'channel_discuss_ch'))
  assert.equal(decodeMessage(message('op', {}, 'channel_discuss_ch'), nameless)!.senderName, '참여자(op)'); assert.deepEqual(unknown.asked, [])
  // A post's own card has no writer's name at all.
  assert.equal(decodeMessage(message('op', { isSystem: { booleanValue: true }, type: text('channelPost') }, 'channel_discuss_ch'), dialog)!.senderName, undefined)
})
test('one read a person, two at a time in the order shown; the answer is kept, a failure is not', async () => {
  const { LeftNames } = await names()
  const reads: string[] = [], saved: unknown[] = [], open: (() => void)[] = []
  let line = true, told = 0
  const left = new LeftNames({ read: uid => { reads.push(uid); if (!line) return Promise.reject(new Error('no line')); return new Promise(done => open.push(() => done(uid === 'none' ? null : uid === 'dead' ? profile('', { accountDeleted: { booleanValue: true } }) : profile(`이름 ${uid}`)))) },
    store: (async (command: { kind: string; row?: unknown }) => { if (command.kind === 'left-names-read') return [{ uid: 'a', name: '전 이름' }]; saved.push(command.row); return null }) as never, changed: () => { told++ } })
  left.load(); await wait(60); assert.equal(told, 1)
  assert.equal(left.name('a'), '전 이름', 'the last run\'s name at once, and read anew')
  for (const uid of ['b', 'dead', 'none', 'a', 'b']) left.name(uid)
  assert.deepEqual(reads, ['a', 'b'])
  // Answers within 50 ms of each other are one draw; a busy machine may take longer over them.
  const began = performance.now()
  while (open.length) { open.shift()!(); await wait(0) }
  const took = performance.now() - began
  assert.deepEqual(reads, ['a', 'b', 'dead', 'none'])
  await wait(60); assert.ok(told >= 2 && told <= 2 + Math.floor(took / 50), `several answers draw once: ${told} in ${took} ms`)
  assert.deepEqual([left.name('a'), left.name('b'), left.name('dead'), left.name('none')], ['이름 a', '이름 b', '탈퇴한 계정', ''])
  assert.deepEqual(saved, [{ uid: 'a', name: '이름 a' }, { uid: 'b', name: '이름 b' }, { uid: 'dead', name: '' }], 'an empty answer is not written down')
  assert.equal(reads.length, 4)
  line = false; left.name('late'); await wait(0); left.name('late'); await wait(0); assert.equal(reads.length, 5, 'not again at every drawing')
  line = true; left.retryNow(); assert.equal(reads.length, 6); open.shift()!(); await wait(0); assert.equal(left.known('late'), '이름 late')
  left.close(); left.name('after'); assert.equal(reads.length, 6)
})
test('kept on this device with the account, and gone with it', async () => {
  const { executeLeftName, leftNameTable } = await import('../../src/main/storage/left-name-table')
  const db = new Database(':memory:'); db.exec(leftNameTable)
  for (let index = 0; index < 2003; index++) executeLeftName(db, { kind: 'left-name-save', row: { uid: `u${index}`, name: `${index}` } })
  executeLeftName(db, { kind: 'left-name-save', row: { uid: 'u2002', name: '바뀐 이름' } })
  const rows = executeLeftName(db, { kind: 'left-names-read' })!
  assert.equal(rows.length, 2000); assert.equal(rows.find(row => row.uid === 'u2002')!.name, '바뀐 이름'); assert.equal(rows.some(row => row.uid === 'u0'), false)
  assert.throws(() => executeLeftName(db, { kind: 'left-name-save', row: { uid: '../x', name: 'x' } }))
  assert.equal(readFileSync('src/main/storage/delivery-worker.ts', 'utf8').match(/DELETE FROM left_names;/g)?.length, 2)
})
test('the room\'s media list draws the name that came while it was open', () => {
  const said: { hits: { sender: string }[] }[] = []
  const dialog = applied(sessionWith({}), room({ me: '나' }))
  const media = new RoomMedia('r', { ...dialog }, { seconds: 1, nanoseconds: 0, id: 'm1' }, {} as never, snapshot => said.push(snapshot as never), () => 1)
  media.updateNames({ ...dialog.participantNames }); assert.equal(said.length, 0)
  media.updateNames({ ...dialog.participantNames, gone1: '나간 이' }); assert.equal(said.length, 1)
})
