import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import { entryNetworkFailure, entryPassingFailure } from '../../src/main/accounts/entry-wait'
import { JumpFailure } from '../../src/main/accounts/history-reader'
import type { ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'

// Review 12:40 (contract inquiry-read-entry-1217 R3 덧, Android SR14): what an inquiry room reads again once live is what may
// pass by itself — B610's passing errors, the same in the three apps: unavailable · deadlineExceeded · resourceExhausted ·
// aborted · internal · the transport (no status) · the token step's network (B612). Never again: unknown · cancelled ·
// permission · notFound · data · index. Before, every gRPC status but the refusals and FAILED_PRECONDITION counted as the
// network (firestore-rpc.ts failure), so an UNKNOWN or NOT_FOUND was waited for and read again.
test('R3 덧 the passing errors are read again once live; the others are not', () => {
  for (const reason of ['UNAVAILABLE', 'UNAVAILABLE/no-connection', 'DEADLINE_EXCEEDED', 'RESOURCE_EXHAUSTED', 'ABORTED', 'INTERNAL', '', 'auth'])
    assert.equal(entryPassingFailure(new ReadFailure('network', reason)), true, reason || 'transport')
  for (const reason of ['UNKNOWN', 'CANCELLED', 'NOT_FOUND', 'INVALID_ARGUMENT', 'ALREADY_EXISTS', 'OUT_OF_RANGE', 'UNIMPLEMENTED', 'DATA_LOSS'])
    assert.equal(entryPassingFailure(new ReadFailure('network', reason)), false, reason)
  for (const code of ['permission', 'index', 'data', 'cancelled'] as const) assert.equal(entryPassingFailure(new ReadFailure(code)), false, code)
  assert.equal(entryPassingFailure(new Error('x')), false)
})

// Self-review 19 F1: a chat's entry has no hold for a failure that is not waited for — a failed jumpUnread opens the room at
// its end with nothing held (history-widget.tsx settle), and the bottom read reads the unread above it. Until the review
// decides a chat's hold, a chat still waits for an UNKNOWN as before.
test('SR19 F1 a chat\'s entry still waits for any network-reported status (no hold of its own yet)', () => {
  assert.equal(entryNetworkFailure(new ReadFailure('network', 'UNKNOWN')), true)
  assert.equal(entryNetworkFailure(new JumpFailure('network', '')), true)
})

// The inquiry room: a read around its first unread that met UNKNOWN is a refusal's hold ('failed', said, not read again);
// one that met RESOURCE_EXHAUSTED or ABORTED waits for the room to be live again ('network').
const inquiryId = 'ch-a_me', room = `${documents}/channelInquiries/${inquiryId}`, base = 1_790_000_000
const name = (n: number) => `m${String(n).padStart(4, '0')}`
const message = (n: number): FirestoreDocument => ({ name: `${room}/messages/${name(n)}`, updateTime: { seconds: String(base + n), nanos: 0 }, createTime: { seconds: String(base + n), nanos: 0 },
  fields: { senderId: { stringValue: n % 2 ? 'owner1' : 'me' }, senderType: { stringValue: n % 2 ? 'owner' : 'subscriber' }, type: { stringValue: 'text' },
    text: { stringValue: `글 ${n}` }, createdAt: { timestampValue: { seconds: String(base + n), nanos: 0 } } } } as unknown as FirestoreDocument)
const roomDoc = (): FirestoreDocument => ({ name: room, updateTime: { seconds: String(base), nanos: 0 }, createTime: { seconds: String(base), nanos: 0 },
  fields: { channelOwnerId: { stringValue: 'owner1' }, subscriberId: { stringValue: 'me' }, channelId: { stringValue: 'ch-a' }, channelName: { stringValue: '채널' },
    unreadForSubscriber: { integerValue: '200' },
    lastReadAt: { mapValue: { fields: { me: { timestampValue: { seconds: String(base + 100), nanos: 0 } } } } },
    lastReadMessageId: { mapValue: { fields: { me: { stringValue: name(100) } } } } } } as unknown as FirestoreDocument)
test('R3 덧 an inquiry room\'s read around: UNKNOWN is held and said; RESOURCE_EXHAUSTED and ABORTED wait for the network', async () => {
  for (const [reason, held] of [['UNKNOWN', 'failed'], ['NOT_FOUND', 'failed'], ['RESOURCE_EXHAUSTED', 'network'], ['ABORTED', 'network'], ['INTERNAL', 'network']] as const) {
    const all = Array.from({ length: 500 }, (_, index) => message(index + 1))
    const watches: Array<{ target: { query?: { parent?: string } }; events: WatchEvents }> = []
    const reader = {
      getDocument: async () => roomDoc(),
      watch: (target: { query?: { parent?: string } }, _signal: AbortSignal, events: WatchEvents) => { watches.push({ target, events }); return () => {} },
      query: async (_parent: string, _query: WireObject) => { throw new ReadFailure('network', reason) },
    }
    const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: async () => { throw new Error('offline') } }
    const inquiries = new ChannelInquiries('me', credentials, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => true, () => {}, async () => {}, async () => {})
    ;(inquiries as unknown as { reader: unknown }).reader = reader
    inquiries.openThread({ requestId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', inquiryId })
    const settle = async () => { for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve)) }
    await settle()
    watches.filter(watch => watch.target.query?.parent === room).at(-1)!.events.snapshot(new Map(all.slice(-300).map(doc => [doc.name, doc])))
    await settle()
    assert.equal((inquiries.snapshot!.thread! as unknown as { entryHeld?: string }).entryHeld, held, reason)
  }
})

// Self-review 19 F3: the room's own document read meeting UNKNOWN is not waited for either — no list's copy, no opening again
// by itself; the room says it could not be opened (status 'error'). An UNAVAILABLE takes the list's copy as before.
test('R3 덧 the room document\'s read: UNKNOWN is the notice, UNAVAILABLE opens from the list\'s copy', async () => {
  for (const [reason, late] of [['UNKNOWN', false], ['UNAVAILABLE', true]] as const) {
    const watches: Array<{ target: { query?: { parent?: string } }; stopped?: boolean }> = []
    const reader = {
      getDocument: async () => { throw new ReadFailure('network', reason) },
      watch: (target: { query?: { parent?: string } }) => { const watch: { target: { query?: { parent?: string } }; stopped?: boolean } = { target }; watches.push(watch); return () => { watch.stopped = true } },
      query: async () => [],
      close: () => {},
    }
    const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: async () => { throw new Error('offline') } }
    const inquiries = new ChannelInquiries('me', credentials, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => true, () => {}, async () => {}, async () => {},
      undefined, undefined, () => false, () => roomDoc())
    ;(inquiries as unknown as { reader: unknown }).reader = reader
    inquiries.openThread({ requestId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', inquiryId })
    for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve))
    const value = inquiries.snapshot!.thread! as unknown as { status: string; entryHeld?: string }
    if (late) { assert.equal(value.entryHeld, 'network', reason); assert.ok(watches.some(watch => watch.target.query?.parent === room)) }
    // #479: the messages listen starts with the room's read; a refusal ends it with the read — nothing is left listening.
    else { assert.equal(value.status, 'error', reason); assert.ok(watches.every(watch => watch.stopped), 'nothing left listening') }
    inquiries.close()
  }
})
