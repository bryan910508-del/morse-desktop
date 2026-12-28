import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { againRest, failedRest, heldMessage, heldQuery, heldReactions, heldTarget, HeldMessages, readMessage, refusedRest, takeHeldLine as lineOf, watchMessages } from '../../src/main/accounts/held-messages'
import { withOwnReactions } from '../../src/main/accounts/reaction-updates'
import { unwrittenDirect } from '../../src/main/accounts/hidden-chats'
import type { WatchEvents } from '../../src/main/network/firestore-rpc'
import { decodeDialog, documents, ReadFailure, type FirestoreDocument, type HeldRoom, type ReadDialog } from '../../src/main/network/firestore-values'

// #906 (contracts/blocked-peer-answer-draft.md, 계약 2 §3): what the server kept for its sender alone, found by one listen for the account.
export const heldDoc = (chatId: string, id: string, at: number, more: Record<string, unknown> = {}, sender = 'me'): FirestoreDocument => ({ name: `${documents}/chats/${chatId}/senderOnly/${id}`,
  updateTime: { seconds: String(at), nanos: 0 }, fields: { senderId: { stringValue: sender }, text: { stringValue: id }, type: { stringValue: 'text' }, status: { stringValue: 'sent' },
    createdAt: { timestampValue: { seconds: String(at), nanos: 0 } }, ...more } } as unknown as FirestoreDocument)

function account(allowed = (): void => {}) {
  const listens: { target: unknown; events: WatchEvents; stopped: boolean }[] = [], heard: string[][] = []; let now = 1_000_000
  const held = new HeldMessages('me', { signal: new AbortController().signal } as never, allowed, chats => heard.push([...chats].sort()), () => now, () => ({
    watch: (target: never, _signal: never, events: WatchEvents) => { const one = { target, events, stopped: false }; listens.push(one); return () => { one.stopped = true } }, close: () => {} }) as never)
  const say = (...docs: FirestoreDocument[]): void => listens.at(-1)!.events.snapshot(new Map(docs.map(doc => [doc.name, doc])))
  const fail = (code: 'permission' | 'index' | 'data' | 'network'): void => { listens.at(-1)!.events.state('error', new ReadFailure(code)) }
  return { held, listens, heard, say, fail, later: (ms: number) => { now += ms }, live: () => listens.filter(one => !one.stopped).length }
}
const ids = (docs: FirestoreDocument[]): string[] => docs.map(doc => doc.name.split('/').at(-1)!)

test('one listen asks for this account’s own in every room, and a single one is asked for the same way', () => {
  assert.deepEqual(heldTarget('me'), { query: { parent: documents, structuredQuery: { from: [{ collectionId: 'senderOnly', allDescendants: true }],
    where: { fieldFilter: { field: { fieldPath: 'senderId' }, op: 'EQUAL', value: { stringValue: 'me' } } } } } })
  assert.match(JSON.stringify(heldQuery('me', 'c1', 'm1')), /"senderId".*"me".*"__name__".*chats\/c1\/senderOnly\/m1/)
})

test('a held message is named as the room’s own; another’s, one without a time and any other path are not taken', () => {
  assert.equal(heldMessage(heldDoc('c1', 'm1', 5), 'me')!.doc.name, `${documents}/chats/c1/messages/m1`)
  assert.equal(heldMessage(heldDoc('c1', 'm1', 5, {}, 'you'), 'me'), null)
  assert.equal(heldMessage(heldDoc('c1', 'm1', 5, { createdAt: { stringValue: 'x' } }), 'me'), null)
  assert.equal(heldMessage({ ...heldDoc('c1', 'm1', 5), name: `${documents}/chats/c1/messages/m1` }, 'me'), null)
})

test('each room has its own, newest first; only the rooms that moved are told; one that did not move stays the same object', () => {
  const a = account(); a.held.resume(); assert.equal(a.held.known, false)
  a.say(heldDoc('c1', 'm1', 5), heldDoc('c1', 'm2', 9), heldDoc('c2', 'n1', 7)); assert.equal(a.held.known, true)
  assert.deepEqual(ids(a.held.of('c1')), ['m2', 'm1']); assert.deepEqual(ids(a.held.of('c2')), ['n1']); assert.deepEqual(a.held.of('c3'), [])
  assert.ok(a.held.has('c1', 'm1')); assert.equal(a.held.has('c1', 'n1'), false); const before = a.held.get('c1', 'm2')
  a.say(heldDoc('c1', 'm2', 9), heldDoc('c2', 'n1', 7)); assert.deepEqual(ids(a.held.of('c1')), ['m2'], 'one that went is gone'); assert.equal(a.held.get('c1', 'm2'), before)
  a.say(heldDoc('c1', 'm2', 9), heldDoc('c2', 'n1', 7)); assert.deepEqual(a.heard, [['c1', 'c2'], ['c1']])
})

test('one whose time to go has come is not given', () => {
  const a = account(); a.held.resume(); const at = Math.floor(Date.now() / 1000)
  a.say(heldDoc('c1', 'old', at - 100, { deleteAt: { timestampValue: { seconds: String(at - 50), nanos: 0 } } }), heldDoc('c1', 'new', at - 90, { deleteAt: { timestampValue: { seconds: String(at + 500), nanos: 0 } } }))
  assert.deepEqual(ids(a.held.of('c1')), ['new'])
})

test('a server without the rule: none, quietly, and asked again no sooner than the rest and a new connection', () => {
  const a = account(); a.held.resume(); a.listens[0]!.events.state('error', new ReadFailure('permission'))
  assert.equal(a.held.known, true); assert.equal(a.live(), 0); assert.deepEqual(a.heard, [])
  a.held.resume(); a.held.resume(); assert.equal(a.listens.length, 1, 'the list is built again many times a minute')
  a.later(refusedRest); a.held.resume(); assert.equal(a.listens.length, 2); a.say(heldDoc('c1', 'm1', 5)); assert.ok(a.held.has('c1', 'm1'))
})

test('refused after it had worked, or ended for something else: what is drawn stays, it is asked again by itself, later each time, and what is not here is not known', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const a = account(); a.held.resume(); a.say(heldDoc('c1', 'm1', 5), kept('c1', 'm9', { '❤️': ['me'] })); a.fail('permission')
    assert.ok(a.held.has('c1', 'm1')); assert.ok(a.held.reactions('c1', 'm9')); assert.deepEqual(a.heard, [['c1']], 'nothing is drawn again'); assert.equal(a.held.known, false); assert.equal(a.live(), 0)
    const wait = (ms: number): number => { a.later(ms); mock.timers.tick(ms); return a.listens.length }
    a.held.resume(); assert.equal(a.listens.length, 1, 'the list is built again many times a minute'); assert.equal(wait(againRest - 1), 1); assert.equal(wait(1), 2)
    a.fail('permission'); assert.equal(wait(againRest), 2); assert.equal(wait(againRest), 3, 'later each time'); a.say(heldDoc('c1', 'm1', 5)); assert.equal(a.held.known, true)
    a.fail('permission'); assert.equal(wait(againRest), 4, 'from the start once it worked'); a.held.close()
    const b = account(); b.held.resume(); b.fail('index'); assert.equal(b.held.known, false); assert.equal(b.held.told, true); b.held.resume(); assert.equal(b.listens.length, 1)
    const more = (ms: number): number => { b.later(ms); mock.timers.tick(ms); return b.listens.length }
    assert.equal(more(failedRest), 2); b.fail('data'); assert.equal(more(failedRest), 2); assert.equal(more(failedRest), 3)
    for (let i = 0; i < 6; i++) { b.fail('data'); more(refusedRest) }
    assert.equal(b.listens.length, 9, 'never later than the rest'); b.held.close(); b.fail('data'); assert.equal(more(refusedRest * 2), 9)
  } finally { mock.timers.reset() }
})

test('a listen that starts again and an account at rest keep what is held, as the chats are kept', () => {
  const a = account(); a.held.resume(); a.say(heldDoc('c1', 'm1', 5)); a.listens[0]!.events.reconnecting!()
  assert.equal(a.held.known, false); assert.ok(a.held.has('c1', 'm1')); a.held.pause(); assert.ok(a.held.has('c1', 'm1')); assert.equal(a.live(), 0)
  a.held.resume(); assert.equal(a.live(), 1); a.held.close(); a.held.resume(); assert.equal(a.live(), 0)
  const no = account(() => { throw new Error('away') }); no.held.resume(); assert.equal(no.listens.length, 0)
})

const kept = (chatId: string, messageId: string, reactions: Record<string, string[]>, revision = 'r1', at = 7): FirestoreDocument => ({ ...heldDoc(chatId, `reactions_me_${messageId}`, at, { kind: { stringValue: 'reactions' }, messageId: { stringValue: messageId },
  clientRevision: { stringValue: revision }, reactions: { mapValue: { fields: Object.fromEntries(Object.entries(reactions).map(([emoji, users]) => [emoji, { arrayValue: { values: users.map(stringValue => ({ stringValue })) } }])) } } }) })

test('own reactions kept apart are not a message; a kind this build does not know is neither', () => {
  assert.equal(heldMessage(kept('c1', 'm1', { '❤️': ['me'] }), 'me'), null)
  assert.deepEqual({ ...heldReactions(kept('c1', 'm1', { '❤️': ['me'], '👍': [] }), 'me'), version: '' }, { chatId: 'c1', messageId: 'm1', mine: ['❤️'], revision: 'r1', version: '' })
  const other = heldDoc('c1', 'x', 5, { kind: { stringValue: 'later' } }); assert.equal(heldMessage(other, 'me'), null); assert.equal(heldReactions(other, 'me'), null); assert.equal(heldReactions(heldDoc('c1', 'm1', 5), 'me'), null)
})

test('they take the place of this account’s own on the message, and leave everyone else’s', () => {
  assert.deepEqual(withOwnReactions({ '❤️': ['me', 'you'], '👍': ['me'], '🔥': ['you'] }, 'me', ['🔥', '😂']), { '❤️': ['you'], '🔥': ['you', 'me'], '😂': ['me'] })
  assert.deepEqual(withOwnReactions({ '👍': ['me'] }, 'me', []), {}, 'all taken back')
})

test('a room is told when its kept reactions come, change or go', () => {
  const a = account(); a.held.resume(); a.say(kept('c1', 'm1', { '❤️': ['me'] })); assert.deepEqual(a.held.reactions('c1', 'm1')!.mine, ['❤️']); assert.deepEqual(a.held.of('c1'), [])
  a.say(kept('c1', 'm1', { '❤️': ['me'] })); a.say(kept('c1', 'm1', { '👍': ['me'] }, 'r2', 9)); a.say()
  assert.equal(a.held.reactions('c1', 'm1'), null); assert.deepEqual(a.heard, [['c1'], ['c1'], ['c1']])
})

const roomDoc = (fields: Record<string, unknown>, at = 50): FirestoreDocument => ({ name: `${documents}/chats/c1`, updateTime: { seconds: '1', nanos: 0 }, createTime: { seconds: '1', nanos: 0 },
  fields: { type: { stringValue: 'direct' }, createdBy: { stringValue: 'me' }, participantUids: { arrayValue: { values: [{ stringValue: 'me' }, { stringValue: 'you' }] } }, lastMessage: { stringValue: '' }, lastMessageAt: { timestampValue: { seconds: String(at), nanos: 0 } }, ...fields } } as unknown as FirestoreDocument)
const asRoom = (doc: FirestoreDocument): FirestoreDocument => heldMessage(doc, 'me')!.doc
const roomOf = (docs: FirestoreDocument[]): HeldRoom => ({ list: () => docs, get: id => docs.find(doc => doc.name.endsWith(`/${id}`)) ?? null, reactions: () => null, changed: () => () => {} })
const takeHeldLine = (dialog: ReadDialog, docs: FirestoreDocument[], hidden: (id: string) => boolean) => { dialog.held = roomOf(docs); return lineOf(dialog, hidden) }
const no = (): boolean => false, keep = { pinned: false, open: false, sending: false, draft: false }

test('a room with nothing else in it is a row by its held message: its line, its time, and it is this account’s', () => {
  const value = decodeDialog(roomDoc({}), 'me'); assert.equal(value.unwritten, true); assert.equal(unwrittenDirect(value, 'memo_me', { ...keep, held: value.summary.topMessageId !== undefined }), true)
  // The room is made in the same write as its first message, or a moment after it.
  assert.deepEqual(takeHeldLine(value, [asRoom(heldDoc('c1', 'said', 49))], no), { ends: null })
  assert.equal(value.summary.preview, 'said'); assert.equal(value.summary.top?.seconds, 49); assert.equal(value.summary.topMessageId, 'said'); assert.equal(value.summary.topFromMe, true)
  assert.equal(unwrittenDirect(value, 'memo_me', { ...keep, held: value.summary.topMessageId !== undefined }), false)
  assert.equal(value.roomTop?.topMessageId, undefined)
})

test('the newest of the two is the row’s line; what the room document says stays beside it', () => {
  const written = { lastMessage: { stringValue: 'hers' }, lastMessageId: { stringValue: 'h1' }, lastSenderId: { stringValue: 'you' } }
  const after = decodeDialog(roomDoc(written), 'me'); assert.ok(takeHeldLine(after, [asRoom(heldDoc('c1', 'mine', 60)), asRoom(heldDoc('c1', 'older', 55))], no)); assert.equal(after.summary.preview, 'mine')
  assert.equal(after.roomTop?.topMessageId, 'h1'); assert.equal(after.roomTop?.top?.seconds, 50)
  const before = decodeDialog(roomDoc(written), 'me'); assert.equal(takeHeldLine(before, [asRoom(heldDoc('c1', 'mine', 40))], no), null); assert.equal(before.summary.preview, 'hers'); assert.equal(before.roomTop, undefined)
})

test('one deleted for this account, one from before the room was cleared and one that ended are no line; when the line ends is told', () => {
  const at = Math.floor(Date.now() / 1000), value = decodeDialog(roomDoc({}), 'me'), ends = { deleteAt: { timestampValue: { seconds: String(at + 500), nanos: 0 } } }
  assert.equal(takeHeldLine(value, [asRoom(heldDoc('c1', 'gone', 60))], id => id === 'gone'), null)
  assert.deepEqual(takeHeldLine(value, [asRoom(heldDoc('c1', 'gone', 60)), asRoom(heldDoc('c1', 'left', 55, ends))], id => id === 'gone'), { ends: (at + 500) * 1000 }); assert.equal(value.summary.preview, 'left')
  const cleared = decodeDialog(roomDoc({ historyRevokedAt: { timestampValue: { seconds: '70', nanos: 0 } } }), 'me'); assert.equal(takeHeldLine(cleared, [asRoom(heldDoc('c1', 'old', 60))], no), null)
})

test('a message followed by its id is followed where it is, and goes when it is kept no longer; one of the room’s own is as it was', () => {
  const a = account(); a.held.resume(); a.say(heldDoc('c1', 'mine', 5)); const dialog = { summary: { id: 'c1' }, held: a.held.room('c1') } as unknown as ReadDialog
  const names = ['mine', 'hers', 'none'].map(id => `${documents}/chats/c1/messages/${id}`), seen: string[][] = []; let events: WatchEvents | null = null, asked: unknown = null, stops = 0
  const stop = watchMessages({ watch: (target: unknown, _s: unknown, given: WatchEvents) => { asked = target; events = given; return () => { stops++ } } } as never, dialog, names, new AbortController().signal, { snapshot: rows => { seen.push(ids([...rows.values()])) }, state: () => {} }, 3)
  assert.deepEqual(asked, { documents: { documents: names } }); assert.deepEqual(seen, [], 'nothing before the room answers')
  events!.snapshot(new Map([[names[1]!, { ...asRoom(heldDoc('c1', 'hers', 4)) }]])); a.say(heldDoc('c1', 'mine', 5), heldDoc('c1', 'other', 6)); a.say(heldDoc('c1', 'other', 6)); a.say()
  assert.deepEqual(seen, [['hers', 'mine'], ['hers']], 'told when one of these moved, and only then')
  stop(); a.say(heldDoc('c1', 'mine', 5)); assert.equal(seen.length, 2); assert.equal(stops, 1)
})

test('one read once is read where it is', async () => {
  const dialog = (docs: FirestoreDocument[]) => ({ summary: { id: 'c1' }, held: roomOf(docs) }) as unknown as ReadDialog, asked: string[] = [], reader = { getDocument: async (path: string) => { asked.push(path); return null } }, signal = new AbortController().signal
  assert.equal((await readMessage(reader as never, dialog([asRoom(heldDoc('c1', 'mine', 5))]), 'mine', signal))?.name, `${documents}/chats/c1/messages/mine`); assert.deepEqual(asked, [])
  assert.equal(await readMessage(reader as never, dialog([]), 'gone', signal), null); assert.deepEqual(asked, [`${documents}/chats/c1/messages/gone`])
})
