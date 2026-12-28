import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { documents, readDialogs, type FirestoreDocument } from '../../src/main/network/firestore-values'
import type { ChatMessage, HistorySnapshot, MessagePosition } from '../../src/shared/model'

// #294 (가)-1 (review 12-17 00:3x): a room drawn again from what this window holds took two hidden frames (settling) after
// main's answer — measured 0.06 s on Phase1 (reports/desktop/2026-12-14-294b-phase1-frames). tdesktop draws a History it
// holds in the frame it switches to it: isReadyFor → historyLoaded (history_widget.cpp:3564-3568), the scroll top counted
// from the heights its views keep (countInitialScrollTop) before anything is painted. So the window keeps, for a room it
// left at its bottom, the page it showed, the rows' measured heights and its scroll, and draws them at once when the room
// opens again with nothing new — nothing unread and the same newest message. Synthetic values only.
const position = (seconds: number, id: string): MessagePosition => ({ seconds, nanoseconds: 0, id })
const message = (n: number): ChatMessage => ({ id: `m${n}`, chatId: 'c1', senderId: 'u2', text: `t${n}`, position: position(n, `m${n}`) } as unknown as ChatMessage)
// The list's newest line, as a room's document decodes into it (firestore-values.ts): never written by hand here — a hand-made
// one held the message's id where the app holds the chat's, and the kept room was never drawn once in the app (12-19).
const top = (n: number, messageId: string | null = `m${n}`): { top: MessagePosition | null; topMessageId?: string } => {
  const read = readDialogs([{ name: `${documents}/chats/c1`, updateTime: { seconds: '1', nanos: 0 }, fields: {
    participantUids: { arrayValue: { values: [{ stringValue: 'a' }, { stringValue: 'u2' }] } }, type: { stringValue: 'direct' }, lastMessage: { stringValue: `t${n}` },
    lastMessageAt: { timestampValue: { seconds: String(n), nanos: 0 } }, ...(messageId ? { lastMessageId: { stringValue: messageId } } : {}) } } as unknown as FirestoreDocument], 'a')
  assert.equal(read.dialogs.length, 1)
  const summary = read.dialogs[0]!.value.summary
  return { top: summary.top, topMessageId: summary.topMessageId }
}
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
  const taken = kept.takeKeptView!('a', 'c1', { unreadCount: 0, ...top(3) }, false) as { history: HistorySnapshot } | null
  assert.ok(taken)
  assert.equal(taken.history.status, 'ready')
  assert.equal(taken.history.kept, true, 'not a current snapshot of the listen (B610-D)')
  assert.equal(taken.history.revision, -1, 'main\'s first answer always applies over it')
  assert.equal(kept.takeKeptView!('a', 'c1', { unreadCount: 0, ...top(3) }, false), null, 'taken once')
})

// #479: something unread or a newer message no longer keeps the kept view away — it is drawn marked keptStale (b479-unread-room-open).
test('not drawn from what was kept: a notice\'s message to open at, another account, a room whose newest may be gone', async () => {
  const kept = await load()
  for (const [owner, opening, entry] of [
    [{ unreadCount: 0, ...top(2) }, 'a', false],
    [{ unreadCount: 0, top: null }, 'a', false],
    [{ unreadCount: 0, ...top(3) }, 'a', true],
    [{ unreadCount: 0, ...top(3) }, 'b', false],
    // What was kept may be gone by now: never drawn, not for one frame.
    [{ unreadCount: 0, ...top(3, null) }, 'a', false],
    [{ unreadCount: 0, ...top(3), topCleared: true }, 'a', false],
    [{ unreadCount: 0, ...top(3), restricted: true }, 'a', false],
    [{ unreadCount: 0, ...top(3), autoDeleteSeconds: 86400 }, 'a', false],
    [null, 'a', false]
  ] as const) {
    kept.forgetKeptViews!(); kept.keepView!('a', 'c1', view())
    assert.equal(kept.takeKeptView!(opening, 'c1', owner, entry), null, JSON.stringify([owner, opening, entry]))
  }
})

test('at most 20 rooms are kept, the oldest let go; the lock and an account change forget them all', async () => {
  const kept = await load()
  kept.forgetKeptViews!()
  for (let n = 0; n < 21; n++) kept.keepView!('a', `c${n}`, view())
  assert.equal(kept.takeKeptView!('a', 'c0', { unreadCount: 0, ...top(3) }, false), null)
  assert.ok(kept.takeKeptView!('a', 'c20', { unreadCount: 0, ...top(3) }, false))
  kept.forgetKeptViews!()
  assert.equal(kept.takeKeptView!('a', 'c19', { unreadCount: 0, ...top(3) }, false), null)
  const window = readFileSync('src/renderer/src/window/main-window.tsx', 'utf8')
  assert.match(window, /useEffect\(\(\) => \{ if \(locked\) \{ forgetKeptViews\(\); forgetKeptChannels\(\); forgetKeptPanels\(\); forgetDrawnPictures\(\) \} \}, \[locked\]\)/)
  assert.match(window, /useEffect\(\(\) => \(\) => \{ forgetKeptViews\(\); forgetKeptChannels\(\); forgetKeptPanels\(\); forgetDrawnPictures\(\) \}, \[accountUid\]\)/)
})

test('the window draws a kept room settled, at its kept scroll and heights, and keeps a room it leaves at its bottom', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /const \[seed\] = useState\(\(\) => takeKeptView\(accountUid, chatId, dialog, entryNoteFor\(ui\(\)\.entryMessage, accountUid, chatId\)\)\)/)
  assert.match(widget, /const \[history, setHistory\] = useState\(seed\?\.history \?\? initialHistory\)/)
  assert.match(widget, /const \[settled, setSettled\] = useState\(seed !== null\)/)
  assert.match(widget, /initialOffset: seed\?\.scrollTop \?\? 0, initialRect: seed \? \{ width: seed\.width, height: seed\.height \} : undefined/)
  assert.match(widget, /seed\?\.heights\.get\(entries\[index\]!\.key\)/)
  assert.match(widget, /if \(bottom\.current && settledRef\.current && element && current\.current\.status === 'ready' && !desktop\.value\?\.appLock\.locked\)/)
})

test('the room\'s newest line against a message: by the message\'s id where the list has it, by time alone where it has not', async () => {
  const { compareTop } = await import('../../src/shared/model') as unknown as { compareTop(dialog: object, message: MessagePosition): number }
  assert.equal(typeof compareTop, 'function')
  assert.equal(compareTop(top(3), position(3, 'm3')), 0)
  assert.equal(compareTop(top(3, null), position(3, 'm3')), 0, 'an old room document names no message')
  assert.ok(compareTop(top(4), position(3, 'm3')) > 0); assert.ok(compareTop(top(2), position(3, 'm3')) < 0)
  assert.ok(compareTop(top(3, 'm9'), position(3, 'm3')) > 0, 'another message of the same instant, after it'); assert.equal(compareTop({ top: null }, position(3, 'm3')) < 0, true)
})

test('a kept page whose newest message is the room\'s is current, whatever the chat\'s and the message\'s ids', () => {
  const reader = readFileSync('src/main/accounts/history-reader.ts', 'utf8'), views = readFileSync('src/renderer/src/history/kept-views.ts', 'utf8')
  assert.match(reader, /room = this\.dialog\.roomTop \?\? summary\n/)
  assert.match(reader, /compareTop\(room, rawPosition\(newest, this\.dialog\.summary\.id\)\) > 0/)
  // #479: a page behind the room's newest is drawn marked keptStale; one ahead of it is not drawn.
  assert.match(views, /compareTop\(room, newest\) < 0\) return null/)
  assert.match(views, /compareTop\(room, newest\) > 0/)
  for (const file of [reader, views]) assert.doesNotMatch(file, /comparePosition\((?:(?:owner|room)\.)?top,/)
})

test('a kept room stays drawn while main only says it is loading: the first page, or a failure, takes its place', async () => {
  const kept = await load()
  kept.forgetKeptViews!(); kept.keepView!('a', 'c1', view())
  const { history } = kept.takeKeptView!('a', 'c1', { unreadCount: 0, ...top(3) }, false) as { history: HistorySnapshot }
  const loading = { ...page(0), revision: 9, status: 'loading' } as HistorySnapshot
  assert.equal(typeof kept.staysDrawn, 'function')
  assert.equal(kept.staysDrawn!(history, loading), true)
  assert.equal(kept.staysDrawn!(history, { ...page(2), revision: 9 }), false)
  assert.equal(kept.staysDrawn!(history, { ...loading, status: 'error' }), false)
  assert.equal(kept.staysDrawn!({ ...page(3), kept: true }, loading), false, 'main\'s own page is main\'s to take back')
  assert.match(readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8'), /const previous = current\.current\n\s*if \(staysDrawn\(previous, next\)\) return\n/)
})

