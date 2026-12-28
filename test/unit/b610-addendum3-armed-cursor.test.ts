import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { EntryWait, type WaitingHistory } from '../../src/main/accounts/entry-wait'
import type { HistorySnapshot, MessagePosition } from '../../src/shared/model'
import type { ReadCursor } from '../../src/shared/read-receipts'

// Contract B610 «덧 3» (review 23:3x): the one move after the tail (#5-D, 15 s) goes to the first unread as it was when the
// wait was armed — Telegram fixes the read state the room was first seen with while it stays (TI fixedCombinedReadStates,
// tdesktop's unread bar). The isolated run (reports/desktop/2026-11-12-android-findings-crosscheck.md §4-3, 20 s) showed
// the window placing main's window by the cursor the tail had just moved, so it opened an old window with no divider.
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

test('main reads around the first unread by the cursor the wait was armed with, even after the tail was read', async () => {
  let release: () => void = () => {}
  const asked: ReadCursor[] = []
  const history = { moves: 0, nextLive: () => new Promise<void>(done => { release = done }), idle: async () => {}, messageTarget: async () => null,
    unreadTarget: async (cursor: ReadCursor) => { asked.push(cursor); return { seconds: 1, nanoseconds: 0, id: 'first-unread' } as MessagePosition },
    jump: async () => ({ focusMessageId: 'first-unread' }) as HistorySnapshot, unreadWaiting: () => {} } as WaitingHistory
  const waits = new EntryWait(() => history)
  const armed = { at: 1000, id: 'm10' }
  waits.armUnread(history, armed, 'me')
  // Meanwhile the tail was shown and read: the room's read position is now the newest (not passed to the wait).
  release(); await tick(); await tick()
  assert.deepEqual(asked, [armed])
})

test('the window opens main\'s late window at its message under the divider — never at an old window\'s bottom', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  const start = widget.indexOf("entryWaiting.current?.kind === 'unread') {"), end = widget.indexOf('} else if (focusMoved(previous, next)) {', start)
  const branch = widget.slice(start, end)
  assert.match(branch, /openAt\(next\.focusMessageId, next\.messages\)/, 'the divider above the message main read around')
  assert.doesNotMatch(branch, /unreadEntry\(/, 'not counted again by the read position the tail has since moved')
  assert.doesNotMatch(branch, /openAt\(null\)|openAt\(entry\.kind === 'message' \? entry\.id : null/, 'no move without a divider')
})
