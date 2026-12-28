// Carried from the line after March (tests of 188eccb16).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// U1 · U2 (contracts/desktop-local-read-overlay-draft.md; review 14:2x: «전부 읽음 → 0» first, 120 s, cleared once the server's
// read covers it): a read decided here waited for the server's recount before any number moved — offline, for ever. Telegram
// lowers its own count first (data_histories.cpp:338-339 · :538-541); iOS applies the read to its store first
// (MorseMessageSyncEngine.swift:1134 · AppState.swift:7875-7891). Now main keeps the reads it decided (LocalReads): a read
// through the newest message shows 0 everywhere the count is read — rows, tabs, badge, title — until the server's copy covers
// it, a newer message comes, or 120 s pass connected. A mark set here shows at once the same way. (Partial reads, V6/V7: next.)
test('D86c-U1/U2 a read decided here shows at once and gives way to the server', async () => {
  const { LocalReads, localReadHoldMs } = await import('../../src/main/accounts/local-reads')
  assert.equal(localReadHoldMs, 120000)
  let now = 1000
  const reads = new LocalReads('me', () => now)
  // The room's line as it really is: its time a little after the message's, with the chat's id; the message by topMessageId.
  const top = { seconds: 100, nanoseconds: 5000000, id: 'c' }, read = { seconds: 100, nanoseconds: 0, id: 'm3' }
  const row = (extra: Record<string, unknown> = {}) => ({ id: 'c', top, topMessageId: 'm3', unreadCount: 3, markedUnread: false, readPositions: {}, ...extra }) as never
  reads.record('c', read)
  assert.equal((reads.apply(row(), true) as { unreadCount: number }).unreadCount, 0, 'V1 at once')
  now += 10 * 60000
  assert.equal((reads.apply(row(), false) as { unreadCount: number }).unreadCount, 0, 'V2 offline it holds')
  now = 2000
  const fresh = new LocalReads('me', () => now)
  fresh.record('c', read)
  assert.equal((fresh.apply(row(), true) as { unreadCount: number }).unreadCount, 0, 'V3 an older copy of 3 does not bring it back')
  assert.equal((fresh.apply(row({ unreadCount: 0, readPositions: { me: { at: 100000, id: 'm3' } } }), true) as { unreadCount: number }).unreadCount, 0, 'V4')
  assert.equal(fresh.size, 0, 'V4 the server covered it: gone')
  fresh.record('c', read)
  assert.equal((fresh.apply(row({ top: { seconds: 101, nanoseconds: 0, id: 'c' }, topMessageId: 'm4', unreadCount: 1 }), true) as { unreadCount: number }).unreadCount, 1, 'V5 a newer message')
  const short = new LocalReads('me', () => now)
  short.record('c', { seconds: 99, nanoseconds: 0, id: 'm2' })
  assert.equal((short.apply(row(), true) as { unreadCount: number }).unreadCount, 3, 'a read short of the newest waits for the server')
  const all = new LocalReads('me', () => now)
  all.recordTop('c', { top, topMessageId: 'm3' })
  assert.equal((all.apply(row(), true) as { unreadCount: number }).unreadCount, 0, '«읽음으로 표시»')
  all.recordTop('c', { top })
  assert.equal((all.apply(row({ topMessageId: undefined }), true) as { unreadCount: number }).unreadCount, 0, 'an old room, whose newest message is not named')
  const early = new LocalReads('me', () => now)
  early.record('c', read)
  assert.equal((early.apply(row({ readPositions: { me: { at: 100000, id: 'm3' } } }), true) as { unreadCount: number }).unreadCount, 0, 'the server has the read and not yet the count: no 3 between')
  assert.equal((early.apply(row({ unreadCount: 0, readPositions: { me: { at: 100000, id: 'm3' } } }), true) as { unreadCount: number }).unreadCount, 0)
  assert.equal(early.size, 0)
  early.record('c', read)
  assert.equal((early.apply(row({ unreadCount: 0, markedUnread: true, readPositions: { me: { at: 100000, id: 'm3' } } }), true) as { markedUnread: boolean }).markedUnread, true, 'a mark another device sets after it shows')
  const marks = new LocalReads('me', () => now)
  marks.mark('c', true)
  assert.equal((marks.apply(row({ unreadCount: 0 }), true) as { markedUnread: boolean }).markedUnread, true, 'V8 a mark at once')
  assert.equal((marks.apply(row({ unreadCount: 0, markedUnread: true }), true) as { markedUnread: boolean }).markedUnread, true)
  assert.equal(marks.size, 0, 'V8 the server has the mark: gone')
  const late = new LocalReads('me', () => now)
  late.record('c', read)
  now += 120001
  assert.equal((late.apply(row(), true) as { unreadCount: number }).unreadCount, 3, 'V11 120 s connected: the server\'s')
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /const shown = this\.localReads\.apply\(dialog, this\.connection === 'ready'\)/)
  assert.match(session, /this\.manualUnread\.onSet = request => \{/)
  assert.match(readFileSync('src/main/messaging/read-sync.ts', 'utf8'), /await this\.store\(\{ kind: 'read-enqueue', chatId, target, recount \}\)\n\s+this\.recorded\(chatId, target\)/)
  // V9 «모두 읽음» goes chat by chat through the same «읽음으로 표시» (setManualUnread, readToEnd absent): onSet records each.
  // V10 a session's LocalReads ends with it: another account or a new sign-in starts with none.
})
