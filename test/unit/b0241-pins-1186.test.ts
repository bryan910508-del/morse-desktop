// #1186 (user 12-28 09:35: in some room the pinned bar comes and goes at each opening): a pin may stand for a message that is gone. The bar shows a message it
// knows and nothing else; only the server's «no such message» takes one away.
import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { PinnedMessages } from '../../src/main/accounts/pinned-messages'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import { readyPins } from '../../src/shared/pinned-messages'

const start = 1_750_000_000, chatId = 'c1'
const name = (id: string): string => `${documents}/chats/${chatId}/messages/${id}`
const time = (seconds: number) => ({ timestampValue: { seconds: String(seconds), nanos: 0 } })
const doc = (id: string, index: number, fields: Record<string, unknown> = {}): FirestoreDocument => ({ name: name(id), updateTime: { seconds: '1', nanos: 0 },
  fields: { createdAt: time(start + index * 60), senderId: { stringValue: 'peer' }, text: { stringValue: id }, type: { stringValue: 'text' }, status: { stringValue: 'sent' }, ...fields } }) as unknown as FirestoreDocument
const dialog = (pinned: string[], cutoff: number | null = null): ReadDialog => ({ summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: ['me', 'peer'], preview: '', unreadCount: 0, readPositions: {}, top: null, pinnedForAll: pinned },
  cutoff: cutoff === null ? null : { seconds: cutoff, nanoseconds: 0, id: '' }, participantNames: { me: 'me', peer: 'peer' }, accountUid: 'me' }) as unknown as ReadDialog

const settle = async (): Promise<void> => { for (let turn = 0; turn < 20; turn++) await Promise.resolve() }
function room(store: () => Promise<string[]> = async () => []) {
  const asked: WatchEvents[] = [], seen: string[] = [], stopped: number[] = []
  const reader = { watch: (_target: unknown, _signal: AbortSignal, events: WatchEvents) => { const at = asked.push(events) - 1; return () => { stopped.push(at) } } } as unknown as FirestoreReader
  // What the bar shows, at every drawing.
  const look = (): string => { const shown = readyPins(pins.snapshot(chatId, 3), chatId).map(item => item.preview).join(); if (seen.at(-1) !== shown) seen.push(shown); return shown }
  const pins: PinnedMessages = new PinnedMessages(new AbortController().signal, ((command: { all?: true }) => command.all ? Promise.resolve([]) : store()) as never, () => { look() })
  const open = async (next: ReadDialog): Promise<void> => { pins.bind(next, reader); look(); await settle(); look() }
  const answer = (...rows: FirestoreDocument[]): void => { asked.at(-1)!.snapshot(new Map(rows.map(row => [row.name, row]))); asked.at(-1)!.state('ready'); look() }
  return { pins, asked, seen, stopped, look, open, answer, leave: () => pins.clear(true) }
}
beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }))
afterEach(() => mock.timers.reset())

for (const [what, cutoff, rows] of [
  ['deleted', null, []],
  ['gone by its own time', null, [doc('a', 1, { deleteAt: time(start + 120) })]],
  ['in a history that was cleared', start + 3600, [doc('a', 1)]]
] as const) test(`a pin whose message is ${what}: no bar comes, at the first opening or the next`, async () => {
  const at = room()
  for (let time = 0; time < 3; time++) { await at.open(dialog(['a'], cutoff)); at.answer(...rows); at.leave() }
  assert.deepEqual(at.seen, [''])
})
test('one of several is gone: the others are there from the first drawing of the next opening, and that one never', async () => {
  const at = room()
  await at.open(dialog(['a', 'b', 'c'])); at.answer(doc('a', 1), doc('c', 3)); at.leave()
  await at.open(dialog(['a', 'b', 'c'])); at.answer(doc('a', 1), doc('c', 3))
  assert.deepEqual(at.seen, ['', 'a,c'])
  assert.equal(at.pins.count(chatId), 2, 'and it is not one of those that may be pinned at once')
})
test('its message comes back: so does the bar, in the open room and at an opening', async () => {
  const at = room()
  await at.open(dialog(['a'])); at.answer(); assert.equal(at.look(), ''); at.answer(doc('a', 1)); assert.equal(at.look(), 'a')
})
test('not answered is not «gone»: the bar stays, the pins are asked for again, and later each time', async () => {
  const at = room()
  await at.open(dialog(['a'])); at.answer(doc('a', 1))
  at.asked.at(-1)!.state('error', new ReadFailure('permission')); at.asked.at(-1)!.state('error', new ReadFailure('permission')); at.look()
  mock.timers.tick(999); assert.equal(at.asked.length, 1); mock.timers.tick(1); assert.equal(at.asked.length, 2); assert.deepEqual(at.stopped, [0])
  at.asked.at(-1)!.state('error', new ReadFailure('network')); mock.timers.tick(1000); assert.equal(at.asked.length, 2); mock.timers.tick(1000); assert.equal(at.asked.length, 3)
  assert.deepEqual(at.seen, ['', 'a']); at.answer(); assert.deepEqual(at.seen, ['', 'a', ''], 'the server says it is gone')
  at.asked.at(-1)!.state('error', new ReadFailure('network')); mock.timers.tick(1000); assert.equal(at.asked.length, 4, 'from the start after an answer')
})
test('left after an error, the room has its bar at the next opening; nothing is asked for in a room that closed', async () => {
  const at = room()
  await at.open(dialog(['a'])); at.answer(doc('a', 1)); at.asked.at(-1)!.state('error', new ReadFailure('network')); at.leave()
  mock.timers.tick(60_000); assert.equal(at.asked.length, 1)
  await at.open(dialog(['a'])); assert.deepEqual(at.seen, ['', 'a'])
})
test('#1188 this account\'s own pins are read again when the store did not answer, for as long as the room is open', async () => {
  let fails = 2, reads = 0
  const at = room(async () => { reads++; if (fails-- > 0) throw new Error('busy'); return ['a'] })
  await at.open(dialog([])); assert.equal(at.asked.length, 0); mock.timers.tick(1000); await settle(); assert.equal(reads, 2); mock.timers.tick(2000); await settle(); assert.equal(reads, 3); at.answer(doc('a', 1)); assert.deepEqual(at.seen, ['', 'a'])
  fails = 9; at.leave(); await at.open(dialog([])); assert.equal(at.look(), 'a', 'as it was left'); at.leave(); const before = reads; mock.timers.tick(60_000); await settle(); assert.equal(reads, before)
})
