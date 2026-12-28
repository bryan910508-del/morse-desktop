import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { EntryWait, type WaitingHistory } from '../../src/main/accounts/entry-wait'
import type { HistorySnapshot, MessagePosition } from '../../src/shared/model'

// Self-review 2 #2 · #3 (reports/desktop/2026-11-13-self-review-2.md, review 01:1x). #2: an unread entry that waited for
// the network (#5-D) left the window's «waiting unread» mark up after the tail, and the next window with a new message
// in focus — the person's own search result, pinned message, date, reply or notice, none of them from the wait — was
// taken for the late unread window and opened under the divider instead of centred and marked. Only the jump the wait
// itself makes says so now (snapshot.entry 'unread', from main), and any other focus lets the mark go. #3: the 15 s hold
// timer is let go when the room goes, not left to ask for the history after it.
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const position: MessagePosition = { seconds: 1, nanoseconds: 0, id: 'first-unread' }

function room() {
  let release: () => void = () => {}
  const jumps: Array<string | undefined> = []
  const history = { moves: 0, nextLive: () => new Promise<void>(done => { release = done }), idle: async () => {},
    messageTarget: async () => position, unreadTarget: async () => position, unreadWaiting: () => {},
    jump: async (_target: MessagePosition, entry?: 'unread') => { jumps.push(entry); return { focusMessageId: 'first-unread', entry } as HistorySnapshot } }
  return { history: history as unknown as WaitingHistory, jumps, live: async () => { release(); await tick(); await tick() } }
}

test('the unread wait\'s own jump is marked as the unread entry; a notice\'s wait is not', async () => {
  const unread = room(), unreadWaits = new EntryWait(() => unread.history)
  unreadWaits.armUnread(unread.history, { at: 1000, id: 'm0' }, 'me'); await unread.live()
  assert.deepEqual(unread.jumps, ['unread'])
  const notice = room(), noticeWaits = new EntryWait(() => notice.history)
  noticeWaits.arm(notice.history, 'm5'); await notice.live()
  assert.deepEqual(notice.jumps, [undefined])
})

test('the history publishes the mark with that jump only (cleared by any other jump, the newest or a reload)', () => {
  const reader = readFileSync('src/main/accounts/history-reader.ts', 'utf8')
  // Review 19:3x ② (B606 #3): or 'read', the page around the read position itself.
  // #479: the jump may take the rows read around as the room opened (prepareUnread) — a third argument.
  assert.match(reader, /async jump\(target: MessagePosition, entry\?: 'unread' \| 'read'(?:, early\?: Promise<AroundRows \| null> \| null)?\): Promise<HistorySnapshot>/)
  assert.match(reader, /this\.value\.focusMessageId = target\.id; this\.value\.focusSeq = move; this\.value\.kept = undefined; (?:this\.value\.keptStale = undefined; )?this\.value\.entry = entry/)
  // #294 (가): a jump also clears the kept page's stale mark (history-reader.ts keptStale) — the pin takes the condition.
  const model = readFileSync('src/shared/model.ts', 'utf8')
  assert.match(model, /entry\?: 'unread'/)
})

test('the window opens under the divider only for that mark; another focus centres and lets the waiting mark go', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /\} else if \(\(next\.entry === 'unread' \|\| next\.entry === 'read'\) && next\.focusMessageId && next\.focusMessageId !== previous\.focusMessageId && entryWaiting\.current\?\.kind === 'unread'\) \{/)
  const start = widget.indexOf('} else if (focusMoved(previous, next)) {')
  const branch = widget.slice(start, widget.indexOf('} else if (next.status !== \'ready\')', start))
  // Review 00:1x D2: a notice's message the network held ('message') lets go the same way.
  assert.match(branch, /if \(entryWaiting\.current\?\.kind === 'unread' \|\| entryWaiting\.current\?\.kind === 'message'\) waitEntry\(null\)/)
  assert.match(branch, /align: 'center'/)
})

test('#3: the 15 s hold goes with the room', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  // P2 gaps-63 3-2: the close is handed to historyClosing (the list's «읽지 않음으로 표시» waits for it).
  const start = Math.max(widget.indexOf("alive = false; void window.morse.closeHistory(accountUid, chatId"), widget.indexOf("alive = false; historyClosing(accountUid, chatId, window.morse.closeHistory(accountUid, chatId"))
  assert.ok(start > 0)
  const cleanup = widget.slice(start - 200, start + 520)
  assert.match(cleanup, /if \(unreadHold\.current\) \{ clearTimeout\(unreadHold\.current\.timer\); unreadHold\.current = null \}/)
})
