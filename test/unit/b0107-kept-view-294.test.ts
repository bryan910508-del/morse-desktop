import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { ChatMessage, HistorySnapshot, MessagePosition } from '../../src/shared/model'

// #294 (가)-1 (review 12-17 00:3x): a room drawn again from what this window holds took two hidden frames (settling) after
// main's answer — measured 0.06 s on Phase1 (reports/desktop/2026-12-14-294b-phase1-frames). tdesktop draws a History it
// holds in the frame it switches to it: isReadyFor → historyLoaded (history_widget.cpp:3564-3568), the scroll top counted
// from the heights its views keep (countInitialScrollTop) before anything is painted. So the window keeps, for a room it
// left at its bottom, the page it showed, the rows' measured heights and its scroll, and draws them at once when the room
// opens again with nothing new — nothing unread and the same newest message. Synthetic values only.
const position = (seconds: number, id: string): MessagePosition => ({ seconds, nanoseconds: 0, id })
const message = (n: number): ChatMessage => ({ id: `m${n}`, chatId: 'c1', senderId: 'u2', text: `t${n}`, position: position(n, `m${n}`) } as unknown as ChatMessage)
const page = (count: number): HistorySnapshot => ({ revision: 4, messages: Array.from({ length: count }, (_, n) => message(n + 1)), before: null, hasMore: false,
  status: 'ready', message: '', newerAvailable: false })
const view = (count = 3) => ({ history: page(count), heights: new Map([['m1', 40], ['m2', 52]]), scrollTop: 300, width: 600, height: 500 })

async function load() {
  return import('../../src/renderer/src/history/kept-views') as Promise<Record<string, (...args: unknown[]) => unknown>>
}

test('a room left at its bottom is drawn again from what was kept, when nothing came since', async () => {
  const kept = await load()
  kept.forgetKeptViews!()
  kept.keepView!('a', 'c1', view())
  const taken = kept.takeKeptView!('a', 'c1', { unreadCount: 0, top: position(3, 'm3') }, false) as { history: HistorySnapshot } | null
  assert.ok(taken)
  assert.equal(taken.history.status, 'ready')
  assert.equal(taken.history.kept, true, 'not a current snapshot of the listen (B610-D)')
  assert.equal(taken.history.revision, -1, 'main\'s first answer always applies over it')
  assert.equal(kept.takeKeptView!('a', 'c1', { unreadCount: 0, top: position(3, 'm3') }, false), null, 'taken once')
})

test('not drawn from what was kept: something unread, a newer message, a notice\'s message to open at, another account', async () => {
  const kept = await load()
  for (const [owner, opening, entry] of [
    [{ unreadCount: 1, top: position(3, 'm3') }, 'a', false],
    [{ unreadCount: 0, top: position(4, 'm4') }, 'a', false],
    [{ unreadCount: 0, top: null }, 'a', false],
    [{ unreadCount: 0, top: position(3, 'm3') }, 'a', true],
    [{ unreadCount: 0, top: position(3, 'm3') }, 'b', false]
  ] as const) {
    kept.forgetKeptViews!(); kept.keepView!('a', 'c1', view())
    assert.equal(kept.takeKeptView!(opening, 'c1', owner, entry), null, JSON.stringify([owner, opening, entry]))
  }
})

test('at most 20 rooms are kept, the oldest let go; the lock and an account change forget them all', async () => {
  const kept = await load()
  kept.forgetKeptViews!()
  for (let n = 0; n < 21; n++) kept.keepView!('a', `c${n}`, view())
  assert.equal(kept.takeKeptView!('a', 'c0', { unreadCount: 0, top: position(3, 'm3') }, false), null)
  assert.ok(kept.takeKeptView!('a', 'c20', { unreadCount: 0, top: position(3, 'm3') }, false))
  kept.forgetKeptViews!()
  assert.equal(kept.takeKeptView!('a', 'c19', { unreadCount: 0, top: position(3, 'm3') }, false), null)
  const window = readFileSync('src/renderer/src/window/main-window.tsx', 'utf8')
  assert.match(window, /useEffect\(\(\) => \{ if \(locked\) forgetKeptViews\(\) \}, \[locked\]\)/)
  assert.match(window, /useEffect\(\(\) => \(\) => forgetKeptViews\(\), \[accountUid\]\)/)
})

test('the window draws a kept room settled, at its kept scroll and heights, and keeps a room it leaves at its bottom', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /const \[seed\] = useState\(\(\) => takeKeptView\(accountUid, chatId, \{ unreadCount: dialog\?\.unreadCount \?\? 0, top: dialog\?\.top \?\? null \}, entryNoteFor\(ui\(\)\.entryMessage, accountUid, chatId\)\)\)/)
  assert.match(widget, /const \[history, setHistory\] = useState\(seed\?\.history \?\? initialHistory\)/)
  assert.match(widget, /const \[settled, setSettled\] = useState\(seed !== null\)/)
  assert.match(widget, /initialOffset: seed\?\.scrollTop \?\? 0, initialRect: seed \? \{ width: seed\.width, height: seed\.height \} : undefined/)
  assert.match(widget, /seed\?\.heights\.get\(entries\[index\]!\.key\)/)
  assert.match(widget, /if \(bottom\.current && settledRef\.current && element && current\.current\.status === 'ready' && !desktop\.value\?\.appLock\.locked\)/)
})
