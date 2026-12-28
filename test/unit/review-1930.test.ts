import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { EntryWait, type WaitingHistory } from '../../src/main/accounts/entry-wait'
import { ReadSync } from '../../src/main/messaging/read-sync'
import type { HistorySnapshot, MessagePosition } from '../../src/shared/model'
import type { ReadDialog } from '../../src/main/network/firestore-values'
import type { ReadReceiptCommand, StoredReadReceipt } from '../../src/main/storage/read-receipt-protocol'

// Review 19:3x (reports/desktop/2026-11-16-1930-read-send-entry.md).
const me = 'RAk6me', chatId = 'chat1'
const position = (seconds: number, id: string) => ({ seconds, nanoseconds: 0, id })
function rig(foreground: () => boolean) {
  const sent: string[] = []
  const dialog = { summary: { id: chatId, kind: 'direct', participantUids: [me, 'peer'], unreadCount: 1, readPositions: {} }, cutoff: null, participantNames: {}, accountUid: me } as unknown as ReadDialog
  const pending: StoredReadReceipt = { chatId, observed: position(10, 'm1'), confirmed: null, pending: true, reason: '' }
  let confirmed = false
  const storage = async (command: ReadReceiptCommand) => {
    if (command.kind === 'read-list') return confirmed ? [] : [pending]
    if (command.kind === 'read-confirm') confirmed = true
    return null
  }
  const auth = { signal: new AbortController().signal, sender: { ready: true,
    markRead: async (id: string, target: { id: string }) => { sent.push(`${id}:${target.id}`); return { cursor: { at: 10000, id: target.id } } } } }
  const sync = new ReadSync(me, auth as never, storage as never, () => ({ ready: true, foreground: foreground(), dialogs: new Map([[chatId, dialog]]) }), () => {})
  return { sync, sent }
}
const settle = async () => { for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve)) }

// ① (self-review 11 F3): a read decided while the window was in front waited, unsent, for the window to be in front again —
// behind, under a menu or with the person away, ReadSync stopped sending (active needed foreground) and the session paused
// it, cutting a send under way. tdesktop's isIdle gates only the deciding (MainWindow::markingAsRead); a decided read is
// sent on its timer whatever the window does (Histories::sendReadRequests · sendReadRequest, data_histories.cpp:710-790).
test('① a read already decided is sent with the window behind; a new one is not decided there', async () => {
  const { sync, sent } = rig(() => false)
  sync.resume(); await settle()
  assert.deepEqual(sent, [`${chatId}:m1`], 'the decided read goes')
  assert.equal(await sync.observe(chatId, position(20, 'm2')), false, 'behind: nothing new is decided')
  await sync.close()
})

test('① the window leaving does not cut the reads under way; coming back asks for a look', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  const body = session.slice(session.indexOf('  readingActivityChanged(): void {'), session.indexOf('  notificationHint('))
  assert.match(body, /if \(this\.events\.canRead\(\)\) this\.reads\.resume\(\)\n/)
  assert.doesNotMatch(body, /this\.reads\.pause\(\)/)
})

// ② B606 #3: a chat whose read position is followed by more than 60 of this account's own messages (three pages of 20,
// none a first unread — a send does not move the sender's read position) opened at its end while the server still counted
// it unread; the unread above the end, never shown, were read with it. As an inquiry room's P2: around the read position.
test('② no first unread in the pages after the read position, the room still unread: it opens around the read position and stands there', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  const body = session.slice(session.indexOf('  async jumpUnread(chatId: string)'), session.indexOf('  async jumpMessage('))
  assert.match(body, /const stillUnread = \(\): boolean => \(this\.index\.get\(chatId\)\?\.summary\.unreadCount \?\? 0\) > 0\n/)
  // Self-review 15 F2: by the read position's time — the message itself may be gone.
  // Self-review 16 F5: with no read position too (noReadPosition, at 0), as the network wait does.
  assert.match(body, /if \(!target && stillUnread\(\)\) \{\n\s+const read = await history\.dateTarget\(cursor\.at\)/)
  // F3: the page says it is the read position's (entry 'read'); the window does not match ids.
  assert.match(body, /if \(read\) \{ jumping = true; const around = await history\.jump\(read, 'read'\); done\('read'\); return around \}/)
  assert.match(body, /this\.entryWait\.armUnread\(history, cursor, this\.profile\.uid, stillUnread\)/)
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /const standAtRead = \(read: string, page: readonly ChatMessage\[\]\): void => \{\n\s+const id = inTopic\(read, page\)\n\s+if \(!id\) \{ openAt\(null\); return \}\n\s+firstUnread\.current = null; holdStart\.current = id; holdPlace\.current = null\n\s+pendingScroll\.current = \{ key: id, align: 'start' \}; bottom\.current = false/)
  assert.match(widget, /if \(next\.entry === 'read'\) standAtRead\(next\.focusMessageId!, next\.messages\)\n\s+else openAt\(entry\.kind === 'message' \? entry\.id : null, next\.messages\)/)
  assert.match(widget, /if \(next\.entry === 'read'\) standAtRead\(next\.focusMessageId, next\.messages\)\n\s+else openAt\(next\.focusMessageId, next\.messages\)/, 'after the #5-D wait too')
})

// Self-review 15 F1: the #5-D wait (no network for the read around) asked only for the first unread once live; finding
// none it ended, the tail stood and its bottom read read the unread above, never shown — the harm B606 #3 is about.
test('② the network wait, once live, goes to the read position too when no first unread is found and the room is still unread', async () => {
  const tick = () => new Promise(resolve => setTimeout(resolve, 0))
  const at: MessagePosition = { seconds: 1, nanoseconds: 0, id: 'read-here' }
  const room = (unread: boolean) => {
    let release: () => void = () => {}
    const jumps: Array<string | undefined> = []
    const history = { moves: 0, nextLive: () => new Promise<void>(done => { release = done }), idle: async () => {},
      messageTarget: async () => null, unreadTarget: async () => null, dateTarget: async () => at, unreadWaiting: () => {},
      jump: async (_target: MessagePosition, entry?: string) => { jumps.push(entry); return { focusMessageId: at.id, entry } as HistorySnapshot } }
    const waits = new EntryWait(() => history as unknown as WaitingHistory)
    waits.armUnread(history as unknown as WaitingHistory, { at: 1000, id: 'read-here' }, 'me', () => unread)
    return { jumps, live: async () => { release(); await tick(); await tick() } }
  }
  const still = room(true); await still.live()
  assert.deepEqual(still.jumps, ['read'], 'around the read position, marked so')
  const done = room(false); await done.live()
  assert.deepEqual(done.jumps, [], 'nothing unread any more: no move')
})
