// #866 (decided 12-24 17:41, as #848 for chats; the iPhone's journal has done it since before): an inquiry's message deleted for both sides leaves the open
// room when it is pressed, not when the server has answered, and comes back with a word when the server refuses.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import { DocumentWriteFailure, type WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

const inquiryId = 'ch-a_me', room = `${documents}/channelInquiries/${inquiryId}`, base = 1_790_000_000, requestId = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
const doc = (name: string, second: number, fields: Record<string, unknown>): FirestoreDocument => ({ name, updateTime: { seconds: String(base + second), nanos: 0 }, createTime: { seconds: String(base + second), nanos: 0 }, fields }) as unknown as FirestoreDocument
const text = (value: string) => ({ stringValue: value })
const roomDoc = doc(room, 0, { channelOwnerId: text('owner1'), subscriberId: text('me'), channelId: text('ch-a'), channelName: text('채널'), unreadForSubscriber: { integerValue: '0' } })
const message = (id: string, second: number, own = true) => doc(`${room}/messages/${id}`, second, { senderId: text(own ? 'me' : 'owner1'), senderType: text(own ? 'subscriber' : 'owner'), type: text('text'), text: text(id), createdAt: { timestampValue: { seconds: String(base + second), nanos: 0 } } })
const settle = async (): Promise<void> => { for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve)) }
const credentials = { signal: new AbortController().signal, authorization: async () => 'x', reject: async () => {} } as never
async function open(docs: FirestoreDocument[]) {
  const asked: { id: string; answer(): void; refuse(error: unknown): void }[] = []; let events: WatchEvents | null = null, connected = true
  const reader = { getDocument: async () => roomDoc, query: async () => [], close: () => {},
    watch: (target: { query?: { parent?: string } }, _signal: AbortSignal, given: WatchEvents) => { if (target.query?.parent === room) events = given; return () => {} },
    deleteInquiryMessage: (_room: string, id: string) => new Promise<void>((resolve, reject) => { asked.push({ id, answer: resolve, refuse: reject }) }) }
  const inquiries = new ChannelInquiries('me', credentials, () => { if (!connected) throw new Error('offline') }, () => ({ authorName: '나', authorPhotoURL: null }), () => true, () => {},
    async () => {}, async () => {}, () => false, async () => 'unconfirmed', () => false, () => roomDoc)
  ;(inquiries as unknown as { reader: unknown }).reader = reader
  inquiries.openThread({ requestId, inquiryId }); await settle()
  const page = (list: FirestoreDocument[], second: number): void => events!.snapshot(new Map(list.map(one => [one.name, one])), { seconds: String(base + second), nanos: 0 } as never)
  page(docs, 100); await settle()
  return { inquiries, asked, page, shown: () => inquiries.snapshot!.thread!.items.map(item => item.id), remove: (messageId: string) => inquiries.remove({ requestId, inquiryId, messageId }), offline: () => { connected = false } }
}
const all = [message('m1', 1), message('m2', 2), message('m3', 3, false), message('m4', 4)]

test('it is gone from the room before the server answers, and stays gone while the room is read again', async () => {
  const { inquiries, asked, page, shown, remove } = await open(all)
  const done = remove('m2'); await settle()
  assert.deepEqual(shown(), ['m1', 'm3', 'm4'], 'the answer is still out')
  page(all, 101); await settle(); assert.deepEqual(shown(), ['m1', 'm3', 'm4'], 'a page from before the delete does not bring it back')
  asked[0]!.answer(); await done; page(all.filter(one => !one.name.endsWith('m2')), 102); await settle()
  assert.deepEqual(shown(), ['m1', 'm3', 'm4']); inquiries.close()
})
test('several leave together and go to the server one after another', async () => {
  const { inquiries, asked, shown, remove } = await open(all)
  const done = Promise.allSettled([remove('m1'), remove('m2'), remove('m4')]); await settle()
  assert.deepEqual([shown(), asked.map(one => one.id)], [['m3'], ['m1']])
  asked[0]!.answer(); await settle(); asked[1]!.refuse(new DocumentWriteFailure(false, 7)); await settle()
  assert.deepEqual([shown(), asked.map(one => one.id)], [['m2', 'm3'], ['m1', 'm2', 'm4']], 'the refused one is back, and the last still goes')
  asked[2]!.answer(); assert.deepEqual((await done).map(one => one.status), ['fulfilled', 'rejected', 'fulfilled']); inquiries.close()
})
test('an answer that never came brings it back with its own words; without a connection, or for someone else\'s, nothing leaves', async () => {
  const { inquiries, asked, shown, remove, offline } = await open(all)
  const lost = remove('m1'); await settle(); asked[0]!.refuse(new DocumentWriteFailure(true, 4))
  await assert.rejects(lost, /삭제 결과를 확인하지 못했어요/); assert.deepEqual(shown(), ['m1', 'm2', 'm3', 'm4'])
  await assert.rejects(remove('m3'), /내가 보낸 메시지만/); offline(); await assert.rejects(remove('m2'), /offline/)
  assert.deepEqual([shown(), asked.length], [['m1', 'm2', 'm3', 'm4'], 1]); inquiries.close()
})
test('the window hands them over together and says a failure once', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /Promise\.allSettled\(items\.map\(item => trackWrite\(window\.morse\.deleteInquiryMessage\(/)
})
