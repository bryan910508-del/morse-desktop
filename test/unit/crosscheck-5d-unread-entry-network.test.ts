import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { EntryWait, type WaitingHistory } from '../../src/main/accounts/entry-wait'
import type { HistorySnapshot, MessagePosition } from '../../src/shared/model'

// #5-D (reports/desktop/2026-11-12-android-findings-crosscheck.md ②, review 22:3x): the read around the first unread
// (jumpUnread → unreadTarget · jump) met no network, the window settled on the tail with no divider and nothing read it
// again; B598 gap 2's wait covered a notice's message only. tdesktop's firstLoadMessages request waits for the connection
// (MTProto resends what it sent, mtproto/session.cpp:324-341) and the screen waits empty (History::getReadyFor). Now the
// window waits with nothing drawn (at most 15 s, then the tail), and the history reads it once when live again.
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const position: MessagePosition = { seconds: 1, nanoseconds: 0, id: 'first-unread' }
function fake(target: () => Promise<MessagePosition | null> = async () => position) {
  let release: () => void = () => {}
  const calls = { unread: 0, jumps: 0 }
  const history = { moves: 0, nextLive: () => new Promise<void>(done => { release = done }), idle: async () => {},
    messageTarget: async () => null,
    unreadTarget: async () => { calls.unread++; return target() }, unreadWaiting: () => {},
    jump: async () => { calls.jumps++; history.moves++; return { focusMessageId: 'first-unread' } as HistorySnapshot } }
  return { history: history as WaitingHistory & { moves: number }, calls, live: async () => { release(); await tick(); await tick() } }
}
const cursor = { at: 1000, id: 'm0' }

test('an unread entry that met no network reads around the first unread once when the room is live again', async () => {
  const room = fake(), waits = new EntryWait(() => room.history)
  waits.armUnread(room.history, cursor, 'me')
  assert.deepEqual(room.calls, { unread: 0, jumps: 0 })
  await room.live()
  assert.deepEqual(room.calls, { unread: 1, jumps: 1 })
  await room.live()
  assert.deepEqual(room.calls, { unread: 1, jumps: 1 }, 'once')
})

test('moved in between, left, or a second failure: nothing more, nothing said', async () => {
  const moved = fake(), movedWaits = new EntryWait(() => moved.history)
  movedWaits.armUnread(moved.history, cursor, 'me'); moved.history.moves++
  await moved.live(); assert.deepEqual(moved.calls, { unread: 0, jumps: 0 })
  const scrolled = fake(), scrolledWaits = new EntryWait(() => scrolled.history)
  scrolledWaits.armUnread(scrolled.history, cursor, 'me'); scrolledWaits.drop(scrolled.history)
  await scrolled.live(); assert.deepEqual(scrolled.calls, { unread: 0, jumps: 0 })
  const failing = fake(async () => { throw new Error('network') }), failingWaits = new EntryWait(() => failing.history)
  failingWaits.armUnread(failing.history, cursor, 'me')
  await failing.live(); assert.deepEqual(failing.calls, { unread: 1, jumps: 0 }); assert.equal(failingWaits.waiting, false)
  const none = fake(async () => null), noneWaits = new EntryWait(() => none.history)
  noneWaits.armUnread(none.history, cursor, 'me')
  await none.live(); assert.deepEqual(none.calls, { unread: 1, jumps: 0 })
})

test('main answers «wait» for the network and keeps the entry; anything else is «failed» (review 23:4x)', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  const body = session.slice(session.indexOf('  async jumpUnread(chatId: string)'), session.indexOf('  async jumpMessage('))
  assert.match(body, /Promise<HistorySnapshot \| null \| 'wait' \| 'failed'>/)
  // Review 19:3x ② (self-review 15 F1): the wait also knows whether the room is still unread, to go to its read position.
  assert.match(body, /if \(this\.selected === history && entryNetworkFailure\(error\)\) \{ done\('wait'\); this\.entryWait\.armUnread\(history, cursor, this\.profile\.uid, stillUnread\); return 'wait' \}/)
  assert.ok(body.indexOf('this.entryWait.drop()') < body.indexOf('await liveOrLater(history)'), 'a new entry replaces the waiting one')
})

test('the window draws nothing while it waits (15 s at most), the person\'s input draws the tail, and a late read moves it once under the divider', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /const unreadHoldMs = 15000\n/)
  const jump = widget.slice(widget.indexOf('  const jumpUnread = (): void => {'), widget.indexOf('  const jumpEntryMessage = (messageId: string): void => {'))
  assert.match(jump, /if \(next === 'wait'\) \{[\s\S]*waitEntry\(\{ accountUid, chatId, kind: 'unread' \}\)\n\s+const timer = setTimeout\(\(\) => \{ unreadHold\.current = null; settle\(\) \}, unreadHoldMs\)\n\s+unreadHold\.current = \{ settle, timer \}\n\s+return\n/)
  assert.match(widget, /const hold = unreadHold\.current\n\s+if \(hold\) \{ clearTimeout\(hold\.timer\); unreadHold\.current = null; hold\.settle\(\) \}/, 'input: the tail now')
  // Review 19:3x ② (self-review 15 F1): or the read position's page (entry 'read'), stood at with no divider.
  assert.match(widget, /\} else if \(\(next\.entry === 'unread' \|\| next\.entry === 'read'\) && next\.focusMessageId && next\.focusMessageId !== previous\.focusMessageId && entryWaiting\.current\?\.kind === 'unread'\) \{\n[\s\S]*?openAt\(next\.focusMessageId, next\.messages\)/, 'after the tail: once, under the divider (B610 덧 3: main\'s focus)')
})
