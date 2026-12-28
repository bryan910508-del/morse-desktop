// Carried from the line after March (tests of 38f2731e8).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// U1 · U2 rule 2 (contract V6/V7; review 14:2x «부분 읽기 다음»): a read short of the newest message shows what is left only
// when it is sure — the chat on screen holds every message after the read (its window reaches the newest); then the others'
// messages after it are the count (data_histories.cpp:538-541 counts down from what it holds). Else the server's number stands.
test('D86c-U1/U2 rule 2 a read short of the newest shows what is left when the window holds it', async () => {
  const { LocalReads, remainingAfter } = await import('../../src/main/accounts/local-reads')
  const at = (seconds: number, id: string) => ({ seconds, nanoseconds: 0, id })
  const top = at(105, 'm5')
  const messages = [at(100, 'm1'), at(101, 'm2'), at(103, 'm3'), at(104, 'm4'), top].map((position, index) =>
    ({ id: position.id, position, senderId: index === 3 ? 'me' : 'peer', system: index === 2 }))
  assert.equal(remainingAfter({ messages, newerAvailable: false } as never, at(101, 'm2'), 'me'), 1, 'only m5: m3 is a notice, m4 is mine')
  assert.equal(remainingAfter({ messages, newerAvailable: true } as never, at(101, 'm2'), 'me'), undefined, 'V7 the window stops short')
  // The room's line carries the chat's id.
  const line = at(105, 'c')
  const reads = new LocalReads('me', () => 1000)
  const row = (extra: Record<string, unknown> = {}) => ({ id: 'c', top: line, topMessageId: 'm5', unreadCount: 5, markedUnread: false, readPositions: {}, ...extra }) as never
  reads.record('c', at(101, 'm2'), { remaining: 2, top: line })
  assert.equal((reads.apply(row(), true) as { unreadCount: number }).unreadCount, 2, 'V6')
  assert.equal((reads.apply(row({ unreadCount: 1 }), true) as { unreadCount: number }).unreadCount, 1, 'a smaller server number stands')
  assert.equal((reads.apply(row({ top: at(106, 'c'), topMessageId: 'm6', unreadCount: 6 }), true) as { unreadCount: number }).unreadCount, 6, 'a newer message: the server\'s')
  const plain = new LocalReads('me', () => 1000)
  plain.record('c', at(101, 'm2'))
  assert.equal((plain.apply(row(), true) as { unreadCount: number }).unreadCount, 5, 'V7 not sure: the server\'s')
  assert.match(readFileSync('src/main/accounts/session.ts', 'utf8'), /this\.localReads\.record\(chatId, target, this\.partialRead\(chatId, target\)\)/)
})
