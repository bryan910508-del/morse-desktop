import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { decodeDialog, decodeMessage, documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import type { ChatMessage } from '../../src/shared/model'
import { postCovered, unreadCandidate, unreadEntry } from '../../src/shared/unread-entry'

// B604 (contracts/B604-first-unread-candidates.md, review 11-12 10:1x): the first unread is a message the server counts
// (readEligible) whatever its kind — tdesktop History::calculateFirstUnreadMessage (history.cpp:2131-2152), TA
// MessagesStorage.java:9162. Leaving out every service line put the divider under a member line, an auto-delete notice
// or a channel post copy that the server counted, or nowhere.
const s = (stringValue: string) => ({ stringValue })
const uids = (...values: string[]) => ({ arrayValue: { values: values.map(s) } })
const names = (entries: Record<string, string>) => ({ mapValue: { fields: Object.fromEntries(Object.entries(entries).map(([uid, name]) => [uid, s(name)])) } })
const me = 'me', ann = 'ann'
const group = { summary: { id: 'g1', version: '1:0', kind: 'group', title: '그룹', participantUids: [me, ann], preview: '', unreadCount: 0, markedUnread: false,
  readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null },
cutoff: null, participantNames: { me: '나', ann: '안나' }, accountUid: me } as unknown as ReadDialog
const room = (id: string, extra: Record<string, unknown> = {}) => ({ ...group, summary: { ...group.summary, id, ...extra } }) as ReadDialog
const doc = (chat: string, id: string, second: number, fields: Record<string, unknown>): FirestoreDocument => ({
  name: `${documents}/chats/${chat}/messages/${id}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(1_750_000_000 + second), nanos: 0 } }, ...fields }
} as unknown as FirestoreDocument)
const decoded = (dialog: ReadDialog, document: FirestoreDocument): ChatMessage => { const message = decodeMessage(document, dialog); assert.ok(message); return message }
const system = { isSystem: { booleanValue: true }, type: s('text') }
const read = (second: number) => ({ at: (1_750_000_000 + second) * 1000, id: `m${second}` })
const peer = (dialog: ReadDialog, second: number) => decoded(dialog, doc(dialog.summary.id, `m${second}`, second, { senderId: s(ann), type: s('text'), text: s('hi') }))

test('a member line the server counts is the first unread: the divider goes above it', () => {
  const added = decoded(group, doc('g1', 'm2', 2, { ...system, senderId: s(ann), text: s('Anna added me'), systemKind: s('memberAdded'), systemActorUid: s(ann),
    systemTargetUids: uids(me), systemNames: names({ ann: 'Anna', me: 'Me' }) }))
  assert.equal(added.system, true); assert.equal(added.readEligible, true)
  const page = { messages: [peer(group, 1), added, peer(group, 3)], hasMore: true }
  assert.deepEqual(unreadEntry(page, 2, read(1), me), { kind: 'message', id: 'm2' })
})

test('an auto-delete notice the server counts is the first unread', () => {
  // The server writes the notice with the one who set the timer as its sender (B604 덧 #5: no sender, not counted).
  const notice = decoded(group, doc('g1', 'm2', 2, { ...system, senderId: s(ann), text: s('auto-delete'), systemKind: s('autoDeletePolicy') }))
  assert.equal(notice.readEligible, true)
  assert.deepEqual(unreadEntry({ messages: [peer(group, 1), notice, peer(group, 3)], hasMore: true }, 2, read(1), me), { kind: 'message', id: 'm2' })
})

test('a channel post copy in the discussion room is the first unread', () => {
  const discussion = room('channel_discuss_ch1', { discussion: true, channelId: 'ch1' })
  const copy = decoded(discussion, doc('channel_discuss_ch1', 'chpost_p1', 2, { isSystem: { booleanValue: true }, type: s('channelPost'), senderId: s(ann),
    channelId: s('ch1'), channelPostId: s('p1'), channelName: s('채널'), text: s('새 게시물') }))
  assert.equal(copy.system, true); assert.equal(copy.readEligible, true)
  assert.deepEqual(unreadEntry({ messages: [peer(discussion, 1), copy, peer(discussion, 3)], hasMore: true }, 2, read(1), me), { kind: 'message', id: 'chpost_p1' })
})

test('another service line, my own lines and a failed message are passed over', () => {
  const other = decoded(group, doc('g1', 'm2', 2, { ...system, text: s('something'), systemKind: s('somethingNew') }))
  assert.equal(other.readEligible, false)
  const mine = decoded(group, doc('g1', 'm3', 3, { senderId: s(me), type: s('text'), text: s('mine') }))
  const failed = decoded(group, doc('g1', 'm4', 4, { senderId: s(ann), type: s('text'), text: s('x'), status: s('failed') }))
  assert.deepEqual(unreadEntry({ messages: [peer(group, 1), other, mine, failed, peer(group, 5)], hasMore: true }, 1, read(1), me), { kind: 'message', id: 'm5' })
  for (const message of [other, mine, failed]) assert.equal(unreadCandidate(message, read(1), me), false, message.id)
})

test('a voice or video message is the first unread like any other (no kind is skipped)', () => {
  for (const kind of ['voice', 'video'] as const) {
    const message = { ...peer(group, 2), kind, id: `${kind}1` } as ChatMessage
    assert.equal(unreadCandidate(message, read(1), me), true, kind)
    assert.deepEqual(unreadEntry({ messages: [peer(group, 1), message, peer(group, 3)], hasMore: true }, 2, read(1), me), { kind: 'message', id: `${kind}1` })
  }
})

// #420: and, of a call's lines, the ones the server counts (b0315-call-line-420.test.ts C-5).
test('the rule is readEligible, in the room and in main\'s read around the first unread', () => {
  const source = readFileSync('src/shared/unread-entry.ts', 'utf8')
  assert.match(source, /return Boolean\(message\.senderId\) && message\.senderId !== self && message\.readEligible && \(message\.kind !== 'call' \|\| callIsNews\(message\.call\)\) && !postCovered\(message, postMark\) &&\n\s+!readCovers\(cursor, readCursor\(message\.position\)\)\n/)
  assert.match(readFileSync('src/main/accounts/history-reader.ts', 'utf8'), /unreadCandidate\(message, cursor, self, this\.dialog\.summary\.postReadMark\)/, 'unreadTarget picks with the same rule')
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.equal(widget.match(/accountUid, owner\?\.postReadMark(?:, owner)?\)/g)?.length, 5, 'every entry decision passes the post read mark (and so does the first unread a pressed notification goes to, and the one the chosen topic shows; B610-D kept recheck; the #5-D late window takes main focus, B610 addendum 3)')
})

// B604 덧 (reports/server/2026-11-12-b602-b604-apps-crosscheck.md §4, review 11-12 12:2x).
const discussion = room('channel_discuss_ch1', { discussion: true, channelId: 'ch1' })
const copyAt = (second: number, postId: string) => decoded(discussion, doc('channel_discuss_ch1', `chpost_${postId}`, second, { isSystem: { booleanValue: true },
  type: s('channelPost'), senderId: s(ann), channelId: s('ch1'), channelPostId: s(postId), channelName: s('채널'), text: s('새 게시물') }))
const mark = (second: number, postId: string) => ({ at: (1_750_000_000 + second) * 1000, postId })

test('#1 a post copy read in the channel (at or before the post read mark) is not the first unread; one after it is', () => {
  const comment = peer(discussion, 4), read2 = copyAt(2, 'p2'), later = copyAt(5, 'p5')
  const page = { messages: [peer(discussion, 1), read2, peer(discussion, 3), comment, later], hasMore: true }
  assert.deepEqual(unreadEntry({ messages: [peer(discussion, 1), read2, peer(discussion, 3)], hasMore: true }, 2, read(1), me, mark(2, 'p2')), { kind: 'message', id: 'm3' }, 'its own post: covered')
  assert.deepEqual(unreadEntry(page, 3, read(1), me, mark(2, 'p2')), { kind: 'message', id: 'm3' })
  assert.deepEqual(unreadEntry(page, 3, read(1), me, null), { kind: 'message', id: 'chpost_p2' }, 'no mark: the copy counts')
  // isChannelPostCovered: earlier ms, or the same ms with a smaller post id; the mark's own post always.
  assert.equal(postCovered(copyAt(2, 'p2'), mark(3, 'zz')), true)
  assert.equal(postCovered(copyAt(3, 'pa'), mark(3, 'pb')), true)
  assert.equal(postCovered(copyAt(3, 'pc'), mark(3, 'pb')), false)
  assert.equal(postCovered(copyAt(9, 'pb'), mark(3, 'pb')), true, 'its own post')
  assert.equal(postCovered(copyAt(4, 'p4'), mark(3, 'p3')), false)
  assert.equal(postCovered(peer(discussion, 1), mark(9, 'p9')), false, 'a comment is never covered')
})

test('#1 the room carries this account\'s post read mark from its document (a discussion room only, both halves)', () => {
  const at = { timestampValue: { seconds: '1750000002', nanos: 0 } }
  const chat = (fields: Record<string, unknown>) => ({ name: `${documents}/chats/channel_discuss_ch1`, updateTime: { seconds: '5', nanos: 0 }, createTime: { seconds: '1', nanos: 0 },
    fields: { type: s('group'), title: s('토론방'), participantUids: uids(me, ann), channelId: s('ch1'), lastMessageAt: { timestampValue: { seconds: '1790000000', nanos: 0 } }, ...fields } }) as unknown as FirestoreDocument
  const map = (value: unknown) => ({ mapValue: { fields: { [me]: value } } })
  assert.deepEqual(decodeDialog(chat({ isChannelDiscussion: { booleanValue: true }, channelPostReadAt: map(at), channelPostReadPostId: map(s('p2')) }), me).summary.postReadMark, { at: 1_750_000_002_000, postId: 'p2' })
  assert.equal(decodeDialog(chat({ isChannelDiscussion: { booleanValue: true }, channelPostReadAt: map(at) }), me).summary.postReadMark, undefined, 'no post id')
  assert.equal(decodeDialog(chat({ channelPostReadAt: map(at), channelPostReadPostId: map(s('p2')) }), me).summary.postReadMark, undefined, 'not a discussion room')
})

test('#2 no read position, all within the page: counted back over the messages the server counts, not my own or other service lines', () => {
  const other = decoded(group, doc('g1', 'm4', 4, { ...system, text: s('something'), systemKind: s('somethingNew') }))
  const mine = (second: number) => decoded(group, doc('g1', `m${second}`, second, { senderId: s(me), type: s('text'), text: s('mine') }))
  // m1 m2 (read before) · m3 · other · m5 · my m6 · m7 · my m8 — 3 unread (m3 · m5 · m7).
  const messages = [peer(group, 1), peer(group, 2), peer(group, 3), other, peer(group, 5), mine(6), peer(group, 7), mine(8)]
  assert.deepEqual(unreadEntry({ messages, hasMore: true }, 3, null, me), { kind: 'message', id: 'm3' })
  // Fewer counted messages than the count: the room reads from its start (more history), or opens at its first (none).
  assert.deepEqual(unreadEntry({ messages, hasMore: true }, 6, null, me), { kind: 'around' })
  assert.deepEqual(unreadEntry({ messages, hasMore: false }, 6, null, me), { kind: 'message', id: 'm1' })
  assert.deepEqual(unreadEntry({ messages: [mine(1), other], hasMore: false }, 1, null, me), { kind: 'bottom' })
})

test('#5 a message with no sender is not counted', () => {
  const noSender = { ...peer(group, 2), senderId: '', id: 'ns' } as ChatMessage
  assert.equal(unreadCandidate(noSender, read(1), me), false)
  assert.deepEqual(unreadEntry({ messages: [peer(group, 1), noSender, peer(group, 3)], hasMore: true }, 1, read(1), me), { kind: 'message', id: 'm3' })
})
