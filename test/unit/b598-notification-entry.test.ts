import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { entryPageArrived, messageEntry } from '../../src/shared/unread-entry'

// B598 (review 20:3x, reports/desktop/2026-11-11-b595-pair-read.md §3 (가)): a room opened from a notice of this account's
// own message, or of a reaction to it, drew its tail first and moved to the message after jumpMessage came back.
// tdesktop's showHistory(peer, showAtMsgId) shows the message at once when the loaded history holds it (isReadyFor) and
// otherwise draws nothing before the page around it (firstLoadMessages / delayedShowAt). The room now does the same,
// the way it already waits for the page around its first unread (F-MB-003 entryJump).
const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
const apply = widget.slice(widget.indexOf('  const applyHistory = (next: HistorySnapshot): void => {'), widget.indexOf('  const openAt = (id: string | null): void => {'))

test('the first page holds the message: it opens there at once, no round trip; otherwise it waits for the page around it', () => {
  const page = { messages: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }] }
  assert.deepEqual(messageEntry(page, 'm2'), { kind: 'here', id: 'm2' })
  assert.deepEqual(messageEntry(page, 'old'), { kind: 'around', id: 'old' })
  assert.deepEqual(messageEntry({ messages: [] }, 'old'), { kind: 'around', id: 'old' })
  assert.match(apply, /const entry = messageId \? messageEntry\(next, messageId\) : null\n\s+if \(entry\?\.kind === 'here'\) openAtMessage\(entry\.id\)\n\s+else if \(entry\) \{ entryJump\.current = 'message'; jumpEntryMessage\(entry\.id\); return \}/,
    'here: shown with this page; around: the page is not shown (return before setHistory)')
  assert.doesNotMatch(apply, /openAt\(null\); goToEntryMessage\(\)/, 'the tail is no longer drawn first')
})

test('applyHistory\'s order: a waiting room shows nothing until the page around its message, then centres it', () => {
  assert.equal(entryPageArrived({ status: 'loading' }), false)
  assert.equal(entryPageArrived({ status: 'ready' }), false, 'the tail page, still coming in, is not the one waited for')
  assert.equal(entryPageArrived({ status: 'ready', focusMessageId: 'old' }), true)
  // The waiting branch comes first, before the focus, loading and entry branches; it returns before setHistory.
  const waiting = apply.indexOf('if (entryJump.current) {'), focus = apply.indexOf('} else if (focusMoved(previous, next))')
  // C2 pair: the note is this account's (entry-note.ts entryNoteFor).
  const notice = apply.indexOf("} else if (firstUnread.current === undefined && entryNoteFor(ui().entryMessage, accountUid, chatId))"), shown = apply.indexOf('setHistory(next)')
  assert.ok(waiting > 0 && waiting < focus && focus < notice && notice < shown)
  // #5-D: the unread hold and its waiting entry are let go here too, before the page is placed.
  assert.match(apply, /if \(!entryPageArrived\(next\)\) return\n\s+const waited = entryJump\.current\n\s+entryJump\.current = null\n(\s+if \(unreadHold\.current\)[^\n]*\n\s+if \(entryWaiting\.current\?\.kind === 'unread'\)[^\n]*\n)?\s+if \(waited === 'message'\) openAtMessage\(next\.focusMessageId!\)/)
  assert.match(widget, /const openAtMessage = \(id: string\): void => \{\n\s+firstUnread\.current = null; holdStart\.current = null; holdPlace\.current = null\n\s+pendingScroll\.current = \{ key: id, align: 'center' \}; bottom\.current = false\n\s+highlightMessage\(id\)/,
    'in the middle and highlighted, as a jump is; no unread divider at it')
  assert.match(apply, /if \(entry\.kind === 'around'\) \{ entryJump\.current = 'unread'; jumpUnread\(\); return \}/, 'the first unread waits as before')
})

test('a message not reached for another reason settles: the room opens at the bottom of the page it has, with the jump\'s notice', () => {
  const jump = widget.slice(widget.indexOf('  const jumpEntryMessage = (messageId: string): void => {'), widget.indexOf('  const goToEntryMessage = (): void => {'))
  assert.match(jump, /if \(epoch !== entryEpoch\.current \|\| entryJump\.current !== 'message'\) return\n\s+entryJump\.current = null; firstUnread\.current = null; revisions\.current\.history = -1\n\s+void window\.morse\.history\(accountUid, chatId\)/)
  // Review 23:1x (R15): a message the server does not have ('missing') enters as an ordinary unread entry instead
  // (entry-missing.test.ts); review 23:4x: one that failed for good ('failed') stands held at the end (chat-entry-failure.test.ts);
  // the page around it, or a rejection (the network's wait), settles as before.
  assert.match(jump, /window\.morse\.jumpMessage\(accountUid, chatId, messageId\)\.then\(next => \{\n(?:\s+\/\/[^\n]*\n)*\s+if \(epoch !== entryEpoch\.current \|\| entryJump\.current !== 'message'\) return\n\s+if \(next === 'missing'\) \{[\s\S]*?\n\s+\}\n\s+if \(next === 'failed'\) \{[^\n]*\}\n\s+applyHistory\(next\)\n\s+settle\(\)\n\s+\}, reason => \{/,
    'an answer that is not the page around it (no focus) settles too')
  assert.match(jump, /\n\s+controller\.toast\(errorText\(reason, tr\('메시지로 이동하지 못했습니다\.'\)\), 'error'\)\n\s+settle\(\)/)
  const unread = widget.slice(widget.indexOf('  const jumpUnread = (): void => {'), widget.indexOf('  const jumpEntryMessage'))
  assert.match(unread, /entryJump\.current !== 'unread'\) return/, 'each wait settles only itself')
  // A room already open goes to the message from its history, as before; a room left drops the answer (epoch).
  assert.match(widget, /firstUnread\.current !== undefined && !entryJump\.current\) goToEntryMessage\(\)/)
  assert.match(widget, /entryJump\.current = null; entryEpoch\.current\+\+;/)
})
