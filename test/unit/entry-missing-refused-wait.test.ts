import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { visibleReadEnabled } from '../../src/renderer/src/history/visible-read'

// Review 00:1x (iOS cross-check of Desktop R15, reports/ios/2026-11-18-cross-desktop-entry-missing.md D1 · D2), ≈12-31.
// D1: R15 covers a refusal too — a room opened by a message the server will not give (a refusal, the data: a failure that
// is not the network) says so and enters as an ordinary unread entry, as iOS B608 · 2d125149 do. The read of the message
// answered 'failed' (held at the end); it answers 'missing' now. A jump around a message that was found and then failed
// still answers 'failed' (the room reloaded its latest page, history-reader.ts jump).
// D2: a room opened by a notice's message that waits for the network (B598 gap 2) stood at the bottom of its page with
// nothing held, so the bottom read read the unread above it, never shown; iOS holds the tail then (contract R5 · B610 «덧 6»).
// The wait is marked 'message' now and holds reading like the unread tail (B617) until the late jump lands, the person's own
// input, or another room. A room already open keeps reading as it was (B597).
const session = readFileSync('src/main/accounts/session.ts', 'utf8')
const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
const message = session.slice(session.indexOf('  async jumpMessage(chatId: string, messageId: string)'), session.indexOf('  jumpReply(chatId: string'))
const entry = widget.slice(widget.indexOf('  const jumpEntryMessage = (messageId: string): void => {'), widget.indexOf('  const goToEntryMessage = (): void => {'))
const open = widget.slice(widget.indexOf('  const goToEntryMessage = (): void => {'), widget.indexOf('  // The chat was open already when the notice was pressed'))

test('D1: the message read refused (not the network) is «not found» — an ordinary unread entry, as iOS', () => {
  const read = message.slice(message.indexOf('try { target = await history.messageTarget(messageId) }'), message.indexOf('if (!target) return'))
  assert.match(read, /entryNetworkFailure\(error\)\) throw this\.entryWait\.arm\(history, messageId\)/, 'the network still waits')
  assert.match(read, /if \(this\.selected === history\) return 'missing'/)
  assert.ok(!/return 'failed'/.test(read), 'not held at the end')
  const jump = message.slice(message.indexOf('try { next = await history.jump(target) }'))
  assert.match(jump, /if \(this\.selected === history\) return 'failed'/, 'a jump that failed after the message was found: held as before')
})

test('D2: a notice\'s message waiting for the network holds reading until it lands, the person moves, or another room', () => {
  // Review 11-24 18:0x: only for the jump still its own — one a send dropped (cutEntryJump) holds nothing.
  assert.match(entry, /\}, reason => \{\n(?:\s+\/\/[^\n]*\n)*\s+if \(epoch !== entryEpoch\.current \|\| entryJump\.current !== 'message'\) return\n\s+waitEntry\(\{ accountUid, chatId, kind: 'message' \}\)/)
  assert.match(widget, /setUnreadTailHeld\(next\?\.kind === 'unread' \|\| next\?\.kind === 'failed' \|\| next\?\.kind === 'message'\)/)
  assert.equal(visibleReadEnabled({ historyReady: true, connection: 'ready', layers: 0, selecting: false, secret: false, unreadTailHeld: true }), false)
  // The late jump lands (a focus not from the unread wait): the hold goes and what it shows is read.
  assert.match(widget, /if \(entryWaiting\.current\?\.kind === 'unread' \|\| entryWaiting\.current\?\.kind === 'message'\) waitEntry\(null\)\n\s+pendingScroll\.current = \{ key: next\.focusMessageId, align: 'center' \}/)
  assert.match(widget, /if \(waiting\) \{ waitEntry\(null\); void window\.morse\.dropEntryWait\(waiting\.accountUid, waiting\.chatId\)/, 'the person\'s input')
  assert.match(widget, /placeNow\.current = null; waitEntry\(null\)/, 'another room')
  // B597: a room already open goes on reading; its wait is not a hold.
  assert.match(open, /if \(epoch === entryEpoch\.current\) waitEntry\(\{ accountUid, chatId \}\)/)
})
