import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { documents, readDialogs, type FirestoreDocument } from '../../src/main/network/firestore-values'
import type { ChatMessage, HistorySnapshot, MessagePosition } from '../../src/shared/model'

// #479 (12-21, reports/desktop/2026-12-21-479-unread-room-open.md): a room with unread messages opened on nothing — the window's
// kept view was not used, and a room with more unread than a page read three times one after the other (first page → target
// → jump). tdesktop draws a History it holds in the frame it opens (history_widget.cpp:3839-3842) and otherwise asks for the
// page around the read position from the start (firstLoadMessages: offsetId = loadAroundId(), offset = -loadCount / 2,
// history_widget.cpp:5303-5325).
const position = (seconds: number, id: string): MessagePosition => ({ seconds, nanoseconds: 0, id })
const message = (n: number): ChatMessage => ({ id: `m${n}`, chatId: 'c1', senderId: 'u2', text: `t${n}`, position: position(n, `m${n}`) } as unknown as ChatMessage)
const top = (n: number): { top: MessagePosition | null; topMessageId?: string } => {
  const read = readDialogs([{ name: `${documents}/chats/c1`, updateTime: { seconds: '1', nanos: 0 }, fields: {
    participantUids: { arrayValue: { values: [{ stringValue: 'a' }, { stringValue: 'u2' }] } }, type: { stringValue: 'direct' }, lastMessage: { stringValue: `t${n}` },
    lastMessageAt: { timestampValue: { seconds: String(n), nanos: 0 } }, lastMessageId: { stringValue: `m${n}` } } } as unknown as FirestoreDocument], 'a')
  const summary = read.dialogs[0]!.value.summary
  return { top: summary.top, topMessageId: summary.topMessageId }
}
const view = () => ({ history: { revision: 4, messages: [1, 2, 3].map(message), before: null, hasMore: false, status: 'ready', message: '', newerAvailable: false } as HistorySnapshot,
  heights: new Map([['m1', 40]]), scrollTop: 300, width: 600, height: 500 })
const load = () => import('../../src/renderer/src/history/kept-views') as Promise<Record<string, (...args: unknown[]) => unknown>>

test('#479 a room kept at its bottom with new messages since is drawn at once from the kept view, marked keptStale', async () => {
  const kept = await load()
  for (const owner of [{ unreadCount: 2, ...top(5) }, { unreadCount: 0, ...top(5) }, { unreadCount: 1, ...top(3) }]) {
    kept.forgetKeptViews!(); kept.keepView!('a', 'c1', view())
    const taken = kept.takeKeptView!('a', 'c1', owner, false) as { history: HistorySnapshot } | null
    assert.ok(taken, JSON.stringify(owner))
    assert.equal(taken.history.keptStale, true, 'no read and no entry decided on it — the first current snapshot decides')
    assert.equal(taken.history.revision, -1)
  }
  for (const owner of [{ unreadCount: 2, ...top(5), topCleared: true }, { unreadCount: 2, ...top(5), restricted: true }, { unreadCount: 2, ...top(5), autoDeleteSeconds: 60 }]) {
    kept.forgetKeptViews!(); kept.keepView!('a', 'c1', view())
    assert.equal(kept.takeKeptView!('a', 'c1', owner, false), null, JSON.stringify(owner))
  }
  kept.forgetKeptViews!(); kept.keepView!('a', 'c1', view())
  assert.equal(kept.takeKeptView!('a', 'c1', { unreadCount: 2, ...top(5) }, true), null, 'a notice\'s message opens at that message')
})

test('#479 main starts looking for the first unread while the room\'s first page is still on its way', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  const jump = session.slice(session.indexOf('  async jumpUnread(chatId: string)'), session.indexOf('  async jumpMessage(chatId: string'))
  assert.ok(jump.indexOf('history.unreadTarget(cursor') > -1 && jump.indexOf('history.unreadTarget(cursor') < jump.indexOf('await liveOrLater(history)'),
    'the target read starts before the wait for the live page')
  const reader = readFileSync('src/main/accounts/history-reader.ts', 'utf8')
  assert.match(reader.slice(reader.indexOf('  async unreadTarget('), reader.indexOf('  async unreadTarget(') + 400), /this\.value\.status !== 'ready' && this\.value\.status !== 'loading'/)
})

test('#479 a room with more unread than its first page asks for its jump without waiting for that page', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /unreadCount \?\? 0\) > pageSize/)
  assert.match(widget, /earlyUnreadJump/)
})
