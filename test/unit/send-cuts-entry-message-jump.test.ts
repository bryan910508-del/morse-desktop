import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AccountSession } from '../../src/main/accounts/session'
import { JumpFailure } from '../../src/main/accounts/history-reader'
import { ReadFailure } from '../../src/main/network/firestore-values'
import type { HistorySnapshot, MessagePosition } from '../../src/shared/model'

// Review 11-24 18:0x (SR16 G widened, send-cuts-unread-jump.test.ts): a send while a notice's message (B598,
// jumpEntryMessage) is still on its way drops that jump too, as tdesktop's send clears the delayed show at a message among
// every load request (fastShowAtEnd → clearAllLoadRequests → clearDelayedShowAtRequest, history_widget.cpp:1181 ·
// :3911-3919 @42f8a36d4). Main's jumpMessage gives way to the person's move as jumpUnread does; the window drops the jump
// and ignores its late answer or failure. The network's wait (entryWait.arm) is still let go by release.
// And a gap in 9e6e957 the review asked to count again: HistoryReader.jump counts a move itself (moveCount++ as it starts),
// so jumpUnread's moved() was true for any failure of its own jump — the network's wait (#5-D) and 'failed' became null.
const chat = 'chat-1', self = 'me'
const target: MessagePosition = { seconds: 1_750_000_003, nanoseconds: 0, id: 'm3' }
const shown = { status: 'ready', messages: [], revision: 7 } as unknown as HistorySnapshot

type Fake = {
  moves: number; snapshot: HistorySnapshot; dialog: { summary: { id: string } }; jumps: number
  whenLive(): Promise<void>; unreadTarget(): Promise<MessagePosition | null>; dateTarget(): Promise<MessagePosition | null>
  messageTarget(): Promise<MessagePosition | null>; jump(at: MessagePosition): Promise<HistorySnapshot>
  // #479: what the room's opening prepared (HistoryReader.preparedUnread) — nothing here, so the jump reads as before.
  preparedUnread(): null
}
function history(overrides: Partial<Fake> = {}): Fake {
  const fake: Fake = {
    moves: 0, snapshot: shown, dialog: { summary: { id: chat } }, jumps: 0,
    whenLive: async () => {}, preparedUnread: () => null, unreadTarget: async () => target, dateTarget: async () => null, messageTarget: async () => target,
    // As HistoryReader.jump: the move it makes is counted as it starts.
    jump: async () => { fake.moves++; fake.jumps++; return { ...shown, focusMessageId: target.id } as HistorySnapshot },
    ...overrides
  }
  return fake
}
function session(fake: Fake) {
  const armed: string[] = []
  const owner = {
    closed: false, connection: 'ready', status: 'ready', selected: fake, profile: { uid: self },
    index: new Map([[chat, { summary: { id: chat, readPositions: { [self]: { at: 1_750_000_000, id: '' } }, unreadCount: 3 } }]]),
    entryWait: { drop: () => {}, armUnread: () => { armed.push('unread') }, arm: () => { armed.push('message'); return new Error('wait') } }
  }
  const call = <T>(name: 'jumpUnread' | 'jumpMessage', ...args: string[]): Promise<T> =>
    (AccountSession.prototype as unknown as Record<string, (...a: string[]) => Promise<T>>)[name]!.call(owner, ...args)
  return { armed, jumpUnread: () => call<HistorySnapshot | null | 'wait' | 'failed'>('jumpUnread', chat), jumpMessage: () => call<HistorySnapshot | 'missing' | 'failed'>('jumpMessage', chat, target.id) }
}

test('main, the unread: its own jump failing on the network still waits for it (#5-D) — the jump\'s own move is not the person\'s', async () => {
  const fake = history({ jump: async () => { fake.moves++; throw new JumpFailure('network', 'no network') } })
  const room = session(fake)
  assert.equal(await room.jumpUnread(), 'wait')
  assert.deepEqual(room.armed, ['unread'])
})

test('main, the unread: its own jump failing otherwise is still an answer (\'failed\')', async () => {
  const fake = history({ jump: async () => { fake.moves++; throw new ReadFailure('permission') } })
  assert.equal(await session(fake).jumpUnread(), 'failed')
})

test('main, the unread: the person\'s move while the first unread is read gives way — no jump, and no wait for a failure after it', async () => {
  const moving = history({ unreadTarget: async () => { moving.moves++; return target } })
  assert.equal(await session(moving).jumpUnread(), null)
  assert.equal(moving.jumps, 0)
  const failing = history({ unreadTarget: async () => { failing.moves++; throw new ReadFailure('network') } })
  const room = session(failing)
  assert.equal(await room.jumpUnread(), null)
  assert.deepEqual(room.armed, [])
})

test('main, a notice\'s message: the person\'s move while it is looked up gives way — the window as it is, no jump', async () => {
  const fake = history({ messageTarget: async () => { fake.moves++; return target } })
  assert.equal(await session(fake).jumpMessage(), shown)
  assert.equal(fake.jumps, 0)
})

test('main, a notice\'s message: no wait is armed for a look-up that failed after the person moved, nor «not found» said', async () => {
  const offline = history({ messageTarget: async () => { offline.moves++; throw new ReadFailure('network') } })
  const room = session(offline)
  assert.equal(await room.jumpMessage(), shown)
  assert.deepEqual(room.armed, [])
  const gone = history({ messageTarget: async () => { gone.moves++; return null } })
  assert.equal(await session(gone).jumpMessage(), shown)
})

test('main, a notice\'s message: with no move it goes and waits as before', async () => {
  const fake = history()
  assert.equal((await session(fake).jumpMessage() as HistorySnapshot).focusMessageId, target.id)
  const offline = history({ messageTarget: async () => { throw new ReadFailure('network') } })
  const room = session(offline)
  await assert.rejects(room.jumpMessage(), /wait/)
  assert.deepEqual(room.armed, ['message'])
  // A jump the listen cut short (one move: its own) is the network too.
  const cut = history({ jump: async () => { cut.moves++; return shown } })
  const again = session(cut)
  await assert.rejects(again.jumpMessage(), /wait/)
  assert.deepEqual(again.armed, ['message'])
})

const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')

test('the window: a send drops a notice\'s message on its way as it drops the first unread\'s', () => {
  assert.match(widget, /const cutEntryJump = \(\): boolean => \{\n(?:\s+\/\/[^\n]*\n)*\s+if \(!entryJump\.current \|\| \(entryJump\.current === 'unread' && unreadHold\.current\)\) return false\n\s+entryJump\.current = null; firstUnread\.current = null; revisions\.current\.history = -1\n\s+return true\n\s+\}/)
  assert.match(widget, /onSent=\{\(\) => \{ const cut = cutEntryJump\(\);/)
  assert.doesNotMatch(widget, /cutUnreadJump/)
})

test('the window: the late answer or failure of a dropped message jump moves nothing, says nothing and holds nothing', () => {
  const jump = widget.slice(widget.indexOf('  const jumpEntryMessage = (messageId: string): void => {'), widget.indexOf('  const goToEntryMessage = (): void => {'))
  assert.match(jump, /window\.morse\.jumpMessage\(accountUid, chatId, messageId\)\.then\(next => \{\n(?:\s+\/\/[^\n]*\n)*\s+if \(epoch !== entryEpoch\.current \|\| entryJump\.current !== 'message'\) return\n\s+if \(next === 'missing'\)/)
  assert.match(jump, /\}, reason => \{\n(?:\s+\/\/[^\n]*\n)*\s+if \(epoch !== entryEpoch\.current \|\| entryJump\.current !== 'message'\) return\n\s+waitEntry\(\{ accountUid, chatId, kind: 'message' \}\)\n\s+controller\.toast\(errorText\(reason, tr\('메시지로 이동하지 못했습니다\.'\)\), 'error'\)\n\s+settle\(\)/)
})
