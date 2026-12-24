import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// SR16 G (reports/desktop/2026-11-17-1217-merge-readiness.md ③; review 11-24 09:0x, post-launch rank #1): a chat's first
// jump to its unread (jumpUnread) still on its way when the person sends — the send let nothing go (release cuts only the
// network wait's hold), the answer came and took the room up to the first unread, the sent message out of sight below.
// tdesktop's send is the person choosing the end: fastShowAtEnd (history_widget.cpp:1181 @42f8a36d4) clears every load
// request — the first load and the delayed show among them (clearAllLoadRequests, :3911-3919) — and shows the end
// (:3005-3023). Here the window drops the jump and asks for the newest window, and main's jump gives way to that move.
const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
const session = readFileSync('src/main/accounts/session.ts', 'utf8')
const reader = readFileSync('src/main/accounts/history-reader.ts', 'utf8')

test('the window: a send while the first jump is on its way drops it and goes to the newest window', () => {
  // Only a jump still on its way: the network wait (#5-D, unreadHold) is let go by the send as before (D2, release).
  // Review 11-24 18:0x: a notice's message on its way too (send-cuts-entry-message-jump.test.ts).
  assert.match(widget, /const cutEntryJump = \(\): boolean => \{\n(?:\s+\/\/[^\n]*\n)*\s+if \(!entryJump\.current \|\| \(entryJump\.current === 'unread' && unreadHold\.current\)\) return false\n\s+entryJump\.current = null; firstUnread\.current = null; revisions\.current\.history = -1\n\s+return true\n\s+\}/)
  assert.match(widget, /onSent=\{\(\) => \{ const cut = cutEntryJump\(\); sentRelease\.current\?\.\(\); bottom\.current = true; if \(cut \|\| current\.current\.newerAvailable\) void jumpLatest\(cut\) \}\}/)
  // The newest window is asked for although the page on screen says nothing newer (the first page, the jump not in).
  assert.match(widget, /async function jumpLatest\(entryCut = false\): Promise<void> \{/)
  assert.match(widget, /if \(entryCut \|\| current\.current\.newerAvailable\) \{\n\s+const jump = \+\+latestJump\.current/)
})

test('the window: the jump\'s late answer moves nothing once the send dropped it', () => {
  const jump = widget.slice(widget.indexOf('  const jumpUnread = (): void => {'), widget.indexOf('  const jumpEntryMessage = (messageId: string): void => {'))
  assert.match(jump, /void window\.morse\.jumpUnread\(accountUid, chatId\)\.then\(next => \{\n(?:\s+\/\/[^\n]*\n)*\s+if \(epoch !== entryEpoch\.current \|\| entryJump\.current !== 'unread'\) return\n/)
})

test('main: the jump gives way to the person\'s move to the newest (latest counts a move), before it moves the window', () => {
  const body = session.slice(session.indexOf('  async jumpUnread(chatId: string)'), session.indexOf('  async jumpMessage('))
  assert.match(body, /const moves = history\.moves, moved = \(\): boolean => history\.moves !== moves\n/)
  assert.ok(body.indexOf('const moves = history.moves') > body.indexOf('this.entryWait.drop()') && body.indexOf('const moves = history.moves') < body.indexOf('await liveOrLater(history)'), 'counted from the start of the entry')
  // Before each jump: the read position's page (B606 #3) and the first unread's.
  const read = body.indexOf("const around = await history.jump(read, 'read')"), first = Math.max(body.indexOf('const result = target ? await history.jump(target) : null'), body.indexOf('const result = target ? await history.jump(target, undefined, prepared?.around) : null'))
  const checks = [...body.matchAll(/if \(moved\(\)\) \{ done\('moved'\); return null \}/g)].map(match => match.index!)
  assert.equal(checks.length, 2)
  assert.ok(checks[0]! < read && read < checks[1]! && checks[1]! < first, 'one check before each jump')
  // No network meanwhile: the person's move is not armed as a wait either.
  // Review 11-24 18:0x: not once a jump of its own has started — that jump counts a move itself (send-cuts-entry-message-jump.test.ts).
  assert.match(body, /if \(this\.selected === history && !jumping && moved\(\)\) \{ done\('moved'\); return null \}\n\s+if \(this\.selected === history && entryNetworkFailure\(error\)\) \{ done\('wait'\)/)
  // A jump already reading when the move comes ends with the window as it is (HistoryReader.jump's cut, B606 덧 #7).
  assert.match(reader, /latest\(\): HistorySnapshot \{\n\s+if \(this\.value\.status !== 'ready'\) return this\.snapshot\n\s+this\.moveCount\+\+\n\s+this\.cancelPage\(\)/)
  assert.match(reader, /if \(!this\.closed && !this\.failed && this\.moveCount === move\) throw new JumpFailure\('network'/)
})
