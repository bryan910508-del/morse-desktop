import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { EntryWait, type WaitingHistory } from '../../src/main/accounts/entry-wait'
import type { HistorySnapshot, MessagePosition } from '../../src/shared/model'

// Self-review 3 M1 (reports/desktop/2026-11-13-self-review-3.md, review 13:3x): an unread entry that met no network holds
// reading in its window while main waits to read around the first unread (B617). That wait can end without moving the
// room: nothing unread any more ('missing', read on another device), the read failing again ('failed', or a jump that
// fell back to the newest page), the room moved ('left') or the wait dropped. The window was never told, so the room
// went on reading nothing — messages arriving at its bottom included — until the person scrolled. tdesktop's history
// has no such second state: the request done or given up, the history widget reads as usual. Now the history says while
// the wait for its unread entry is armed (snapshot.unreadWait), and the window lets the hold go when it no longer is.
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const position: MessagePosition = { seconds: 1, nanoseconds: 0, id: 'first-unread' }
function fake(target: () => Promise<MessagePosition | null> = async () => position, jump: () => Promise<HistorySnapshot> = async () => ({ focusMessageId: 'first-unread' }) as HistorySnapshot) {
  let release: () => void = () => {}
  const said: boolean[] = []
  const history = { moves: 0, nextLive: () => new Promise<void>(done => { release = done }), idle: async () => {}, messageTarget: async () => null,
    unreadTarget: target, jump: async () => { const next = await jump(); history.moves++; return next },
    unreadWaiting: (waiting: boolean) => { said.push(waiting) } }
  return { history: history as WaitingHistory & { moves: number }, said, live: async () => { release(); await tick(); await tick() } }
}
const cursor = { at: 1000, id: 'm0' }

test('the history says when its unread wait is armed and when it ends, however it ends', async () => {
  const missing = fake(async () => null), waits = new EntryWait(() => missing.history)
  waits.armUnread(missing.history, cursor, 'me')
  assert.deepEqual(missing.said, [true], 'armed')
  await missing.live()
  assert.deepEqual(missing.said, [true, false], 'nothing unread any more: the wait ends without a move, and says so')

  const failed = fake(async () => { throw new Error('offline') }), failedWaits = new EntryWait(() => failed.history)
  failedWaits.armUnread(failed.history, cursor, 'me'); await failed.live()
  assert.deepEqual(failed.said, [true, false], 'a second failure')

  const fellBack = fake(undefined, async () => { throw new Error('latest page again') }), fellBackWaits = new EntryWait(() => fellBack.history)
  fellBackWaits.armUnread(fellBack.history, cursor, 'me'); await fellBack.live()
  assert.deepEqual(fellBack.said, [true, false], 'a jump that fell back to the newest page')

  const moved = fake(), movedWaits = new EntryWait(() => moved.history)
  movedWaits.armUnread(moved.history, cursor, 'me'); moved.history.moves++; await moved.live()
  assert.deepEqual(moved.said, [true, false], 'the room moved meanwhile')

  const dropped = fake(), droppedWaits = new EntryWait(() => dropped.history)
  droppedWaits.armUnread(dropped.history, cursor, 'me'); droppedWaits.drop(dropped.history)
  assert.deepEqual(dropped.said, [true, false], 'dropped')

  const jumped = fake(), jumpedWaits = new EntryWait(() => jumped.history)
  jumpedWaits.armUnread(jumped.history, cursor, 'me'); await jumped.live()
  assert.deepEqual(jumped.said, [true, false], 'the late move comes first (its window still marked as waited for), then the end')
})

test('a new unread wait on the same history keeps it armed; a notice wait never arms it', async () => {
  const room = fake(), waits = new EntryWait(() => room.history)
  waits.armUnread(room.history, cursor, 'me'); waits.drop(); waits.armUnread(room.history, cursor, 'me')
  await room.live()
  assert.equal(room.said.at(-1), false)
  const again = fake(async () => null), againWaits = new EntryWait(() => again.history)
  againWaits.armUnread(again.history, cursor, 'me')
  againWaits.armUnread(again.history, cursor, 'me')
  assert.deepEqual(again.said, [true], 'replaced by another unread wait: still armed, nothing said in between')
  const notice = fake(), noticeWaits = new EntryWait(() => notice.history)
  noticeWaits.arm(notice.history, 'm1'); await notice.live()
  assert.deepEqual(notice.said, [], 'a notice wait holds no reading')
})

test('the reader keeps the mark on its snapshot, and the window lets the hold go when it is gone', () => {
  const reader = readFileSync('src/main/accounts/history-reader.ts', 'utf8')
  assert.match(reader, /  unreadWaiting\(waiting: boolean\): void \{/)
  assert.match(reader, /unreadWait: waiting \|\| undefined/)
  const model = readFileSync('src/shared/model.ts', 'utf8')
  assert.match(model, /  unreadWait\?: true\n/)
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  const apply = widget.slice(widget.indexOf('  const applyHistory = (next: HistorySnapshot): void => {'), widget.indexOf('    if (entryJump.current) {'))
  assert.match(apply, /if \(entryWaiting\.current\?\.kind === 'unread' && !next\.unreadWait\) endUnreadWait\(\)/, 'before the entry page check: the hold may still be on')
  assert.match(widget, /const endUnreadWait = \(\): void => \{ const hold = unreadHold\.current; if \(hold\) \{ clearTimeout\(hold\.timer\); unreadHold\.current = null; hold\.settle\(\) \}; waitEntry\(null\) \}/)
})
