import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { EntryWait, entryNetworkFailure, type WaitingHistory } from '../../src/main/accounts/entry-wait'
import { HistoryReader, JumpFailure } from '../../src/main/accounts/history-reader'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import type { HistorySnapshot, MessagePosition } from '../../src/shared/model'
import en from '../../src/shared/i18n/en.json'
import ru from '../../src/shared/i18n/ru.json'

// B598 gap 2 (reports/desktop/2026-11-12-b598-gap2-plan.md §3 (나) · (나-2) · (나-4), review 11-12 08:4x): a notice's
// message in a room this run has opened before (its kept page on screen at once) that is not in that page, pressed
// offline, used to leave the room empty for 15 s, then open at the bottom with «…새로고침해 주세요» and never go to the
// message once the network was back. Now the page stays with a notice that says it will go there, the room goes there
// once on the next live snapshot unless the person moved or left, and a listen that has ended with an error does not
// hold the entry for 15 s.
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const waitKey = '메시지로 이동하지 못했습니다. 연결되면 그 메시지로 이동합니다.', waitText = '메시지로 이동하지 못했어요. 연결되면 그 메시지로 이동해요.'
const position: MessagePosition = { seconds: 1_750_000_000, nanoseconds: 0, id: 'target' }

function fakeHistory(options: { target?: () => Promise<MessagePosition | null> } = {}) {
  let release: (() => void) | null = null
  const calls = { targets: 0, jumps: 0 }
  const history = {
    moves: 0,
    nextLive: () => new Promise<void>(done => { release = done }),
    idle: async () => {},
    messageTarget: async () => { calls.targets++; return options.target ? options.target() : position },
    jump: async () => { calls.jumps++; history.moves++; return { focusMessageId: 'target' } as HistorySnapshot }
  }
  return { history: history as WaitingHistory & { moves: number }, calls, live: async () => { release?.(); await tick(); await tick() } }
}

test('a notice\'s message not reached for the network: the notice says so, and the room goes there once when it is live again', async () => {
  const room = fakeHistory()
  const waits = new EntryWait(() => room.history)
  const error = waits.arm(room.history, 'target')
  assert.equal(error.message, waitText)
  assert.equal(waits.waiting, true)
  assert.deepEqual(room.calls, { targets: 0, jumps: 0 }, 'nothing is read before the room is live')
  await room.live()
  assert.deepEqual(room.calls, { targets: 1, jumps: 1 })
  assert.equal(waits.waiting, false)
  await room.live()
  assert.deepEqual(room.calls, { targets: 1, jumps: 1 }, 'once only')
})

test('the person moved, the room was left, or a new notice came: the waiting message is not gone to', async () => {
  // A jump or the newest again in the room (moves).
  const moved = fakeHistory()
  const movedWaits = new EntryWait(() => moved.history)
  movedWaits.arm(moved.history, 'target'); moved.history.moves++
  await moved.live()
  assert.deepEqual(moved.calls, { targets: 0, jumps: 0 })
  // Their own scrolling (dropEntryWait → drop).
  const scrolled = fakeHistory()
  const scrolledWaits = new EntryWait(() => scrolled.history)
  scrolledWaits.arm(scrolled.history, 'target'); scrolledWaits.drop(scrolled.history)
  await scrolled.live()
  assert.deepEqual(scrolled.calls, { targets: 0, jumps: 0 })
  // Another room on screen.
  const left = fakeHistory(), other = fakeHistory()
  const leftWaits = new EntryWait(() => other.history)
  leftWaits.arm(left.history, 'target')
  await left.live()
  assert.deepEqual(left.calls, { targets: 0, jumps: 0 })
  // A drop for another history leaves this one waiting.
  const kept = fakeHistory()
  const keptWaits = new EntryWait(() => kept.history)
  keptWaits.arm(kept.history, 'target'); keptWaits.drop(other.history)
  await kept.live()
  assert.deepEqual(kept.calls, { targets: 1, jumps: 1 })
  // The person moves while the message is being read again.
  let answer: (value: MessagePosition | null) => void = () => {}
  const racing = fakeHistory({ target: () => new Promise(done => { answer = done }) })
  const racingWaits = new EntryWait(() => racing.history)
  racingWaits.arm(racing.history, 'target')
  await racing.live()
  racingWaits.drop(racing.history); answer(position); await tick()
  assert.deepEqual(racing.calls, { targets: 1, jumps: 0 })
})

test('a second failure, or the message gone meanwhile, is let go quietly', async () => {
  const failing = fakeHistory({ target: async () => { throw new ReadFailure('network') } })
  const failingWaits = new EntryWait(() => failing.history)
  failingWaits.arm(failing.history, 'target')
  await failing.live()
  assert.deepEqual(failing.calls, { targets: 1, jumps: 0 }); assert.equal(failingWaits.waiting, false)
  const gone = fakeHistory({ target: async () => null })
  const goneWaits = new EntryWait(() => gone.history)
  goneWaits.arm(gone.history, 'target')
  await gone.live()
  assert.deepEqual(gone.calls, { targets: 1, jumps: 0 }); assert.equal(goneWaits.waiting, false)
})

test('only the network waits: a missing message, a refused or broken read do not', () => {
  assert.equal(entryNetworkFailure(new ReadFailure('network')), true)
  assert.equal(entryNetworkFailure(new JumpFailure('network', 'x')), true)
  assert.equal(entryNetworkFailure(new JumpFailure('missing', 'x')), false)
  for (const code of ['permission', 'index', 'data', 'cancelled'] as const) assert.equal(entryNetworkFailure(new ReadFailure(code)), false, code)
  assert.equal(entryNetworkFailure(new Error('메시지를 찾을 수 없습니다.')), false)
})

const chatId = 'chat1', me = 'me', peer = 'peer'
const dialog = {
  summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount: 0, markedUnread: false,
    readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null },
  cutoff: null, participantNames: { [me]: 'me', [peer]: 'peer' }, accountUid: me
} as unknown as ReadDialog
const doc = (index: number): FirestoreDocument => ({
  name: `${documents}/chats/${chatId}/messages/m${index}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(1_750_000_000 + index), nanos: 0 } }, senderId: { stringValue: peer }, text: { stringValue: `m${index}` }, type: { stringValue: 'text' }, status: { stringValue: 'sent' } }
} as unknown as FirestoreDocument)
function opened(query: () => Promise<FirestoreDocument[]> = async () => []) {
  const watches: WatchEvents[] = []
  const reader = { watch: (_t: unknown, _s: AbortSignal, events: WatchEvents) => { watches.push(events); return () => {} }, query } as unknown as FirestoreReader
  let revision = 0
  const history = new HistoryReader(dialog, reader, () => {}, () => ++revision)
  history.start()
  return { history, events: () => watches[0]! }
}
const settled = async (promise: Promise<void>): Promise<boolean> => { let done = false; void promise.then(() => { done = true }); await tick(); return done }

test('(나-2) a listen that ended with an error does not hold an entry jump; one that is only starting still does (B534)', async () => {
  const room = opened()
  room.events().reconnecting!();
  assert.equal(await settled(room.history.whenLive()), false, 'a reconnecting with no reason is the listen starting')
  const waiting = room.history.whenLive()
  room.events().reconnecting!(new ReadFailure('network'))
  assert.equal(await settled(waiting), true, 'the network is away: the jump goes on now')
  assert.equal(await settled(room.history.whenLive()), true, 'and does not wait again meanwhile')
  room.events().state('ready')
  assert.equal(await settled(room.history.whenLive()), true)
})

test('nextLive waits for the next current snapshot, or the history failing or closing', async () => {
  const room = opened()
  const first = room.history.nextLive()
  assert.equal(await settled(first), false)
  room.events().state('ready')
  assert.equal(await settled(first), true)
  const second = room.history.nextLive()
  assert.equal(await settled(second), false, 'each waits for the next one')
  room.events().reconnecting!(new ReadFailure('network'))
  assert.equal(await settled(second), false, 'a reconnect is not live')
  room.events().state('ready')
  assert.equal(await settled(second), true)
  const failed = opened(), failing = failed.history.nextLive()
  failed.events().state('error', new ReadFailure('permission'))
  assert.equal(await settled(failing), true)
  assert.equal(await settled(failed.history.nextLive()), true)
  const closed = opened(), closing = closed.history.nextLive()
  closed.history.close()
  assert.equal(await settled(closing), true)
})

test('moves: a jump and the newest again count; a jump that met no network says so with its kind', async () => {
  const room = opened(async () => { throw new ReadFailure('network') })
  room.events().snapshot(new Map([doc(2), doc(1)].map(row => [row.name, row]))); room.events().state('ready'); await tick()
  assert.equal(room.history.moves, 0)
  const failure = await room.history.jump({ seconds: 1_749_999_000, nanoseconds: 0, id: 'old' }).then(() => null, error => error)
  assert.ok(failure instanceof JumpFailure); assert.equal(failure.code, 'network')
  assert.equal(failure.message, '메시지로 이동하지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요.', 'in-room jumps say what they said (B597)')
  assert.equal(room.history.moves, 1)
  room.history.latest()
  assert.equal(room.history.moves, 2)
})

test('the session arms the wait for the network only, and the person\'s scrolling lets it go', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  const body = session.slice(session.indexOf('  async jumpMessage(chatId: string, messageId: string)'), session.indexOf('  jumpReply(chatId: string'))
  assert.ok(body.indexOf('this.entryWait.drop()') < body.indexOf('await liveOrLater(history)'), 'a new notice replaces the waiting one')
  assert.equal(body.match(/entryNetworkFailure\(error\)\) throw this\.entryWait\.arm\(history, messageId\)/g)?.length, 2, 'the read of the message and the read around it')
  assert.match(body, /next\.focusMessageId !== target\.id && this\.selected === history && history\.moves === moves \+ 1\) throw this\.entryWait\.arm/, 'a jump a reconnect cut short')
  // Review 23:1x (contract R15): a message gone is an answer now — the window enters as an ordinary unread entry (entry-missing.test.ts).
  assert.match(body, /if \(!target\) return 'missing'/, 'a message gone is not waited for')
  assert.match(session, /dropEntryWait\(chatId: string\): void \{\n\s+if \(this\.selected\?\.dialog\.summary\.id === chatId\) this\.entryWait\.drop\(this\.selected\)/)
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /handle\('drop-entry-wait', \(uid, chatId\) => \{\n\s+if \(accounts\.active\?\.profile\.uid === identifier\(uid\)\) accounts\.active\.dropEntryWait\(identifier\(chatId\)\)/)
  assert.match(readFileSync('src/preload/index.ts', 'utf8'), /dropEntryWait: \(uid, chatId\) => ipcRenderer\.invoke\('morse:drop-entry-wait', uid, chatId\)/)
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  const release = widget.slice(widget.indexOf('    const release = (): void => {'), widget.indexOf("    const events = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const"))
  assert.match(release, /if \(waiting\) \{ waitEntry\(null\); void window\.morse\.dropEntryWait\(waiting\.accountUid, waiting\.chatId\)/)
  const entry = widget.slice(widget.indexOf('  const jumpEntryMessage = (messageId: string): void => {'), widget.indexOf('  // The chat was open already when the notice was pressed'))
  // Review 00:1x D2: in a room opened by the notice the wait also holds reading ('message', entry-missing-refused-wait.test.ts).
  assert.match(entry, /if \(epoch !== entryEpoch\.current \|\| entryJump\.current !== 'message'\) return\n\s+waitEntry\(\{ accountUid, chatId, kind: 'message' \}\)/, 'a notice in a closed room')
  assert.match(entry, /\.catch\(reason => \{\n\s+if \(epoch === entryEpoch\.current\) waitEntry\(\{ accountUid, chatId \}\)/, 'and in the open one')
  assert.match(widget, /placeNow\.current = null; waitEntry\(null\)/, 'another room forgets it')
})

test('the notice is said in each language', () => {
  assert.equal((en as Record<string, string>)[waitKey], 'Couldn\'t go to the message. It will open once you\'re connected.')
  assert.equal((ru as Record<string, string>)[waitKey], 'Не удалось перейти к сообщению. Оно откроется, когда появится подключение.')
})
