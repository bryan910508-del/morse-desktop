import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import en from '../../src/shared/i18n/en.json'
import ru from '../../src/shared/i18n/ru.json'

// Contract attach-schedule «검토 정함 11:3x» (세 앱 맞대기 Q3 · Q6, reports/desktop/2026-11-21-cross-attach-schedule.md).
const session = () => readFileSync('src/main/accounts/session.ts', 'utf8')
const between = (text: string, from: string, to: string) => text.slice(text.indexOf(from), text.indexOf(to))

// Q3: a new 1:1 not made yet takes a scheduled attachment too, as a send now does (B548): its first upload makes the room
// (outbox directCreation → prepareMorseChatMedia) before the queue document is written, so the rules' participant check
// holds. Blocking stays as Y1 · the pending peer (blockedPeerOf with pendingPeer).
test('Q3: the files box offers the queue rows in a new 1:1 not made yet', () => {
  const rows = readFileSync('src/renderer/src/history/deferred-send.tsx', 'utf8')
  const send = between(rows, 'export function attachmentSendRows(', 'export function queuedToast(')
  assert.match(send, /pendingDirects\.some\(item => item\.chatId === chatId\)/)
  assert.doesNotMatch(send, /const later = schedulable && Boolean\(dialog\) && dialog!\.kind !== 'secret'/)
})

test('Q3: the account queues into a pending direct — its peer for «온라인시 보내기», the time checked, a blocked peer refused', () => {
  const check = between(session(), 'private queuedSend(', 'private async writeQueuedAttachment(')
  assert.match(check, /const peer = this\.delivery\.pendingPeer\(chatId\)/)
  assert.match(check, /blockedPeerOf\(null, this\.profile\.uid, this\.contacts\.snapshot\.blocked \?\? null, peer\)/)
  assert.match(check, /recipientId: later\.kind === 'online' \? peer : ''/)
  assert.match(check, /scheduleWindow\(later\.scheduledAt\)/)
  // The room is made by then: the queue document is a message to it, not a first message naming its peer.
  const write = between(session(), 'private async writeQueuedAttachment(', 'private readonly queuedCancelled')
  assert.match(write, /const \{ peerUid: _peer, chatType: _type, \.\.\.wire \} = intent\.wire as unknown as Record<string, unknown>/)
})

// Q6: pressed in time, uploaded past it — TA sends it at once: the queue document is written with its time as it was (the
// worker sends a due one on its next minute; the rules do not hold the time). The list says so, and a notice once.
test('Q6: a time passed during the upload is written as it was, not refused; the list and a notice say it went at once', () => {
  const write = between(session(), 'private async writeQueuedAttachment(', 'private readonly queuedCancelled')
  assert.doesNotMatch(write, /SCHEDULE_PASSED/)
  assert.match(write, /const late = queued\.kind === 'scheduled' && \(queued\.scheduledAt \?\? 0\) <= Date\.now\(\)/)
  assert.ok(write.indexOf('const late =') < write.indexOf('await check.create()'))
  assert.match(write, /if \(late\) \{ this\.lateQueued\.add\(intent\.id\); this\.events\.queuedLate\?\.\(intent\.chatId\) \}/)
  const list = between(session(), 'deferredMessages(): DeferredMessagesSnapshot | null {', 'private queuedSend(')
  // Night queue 11-26: through withLate, a waiting row only (attach-schedule-late-clear.test.ts).
  assert.match(list, /withLate\(held\.items, this\.lateQueued\)/)
  const shared = readFileSync('src/shared/deferred-send.ts', 'utf8')
  assert.match(shared, /export type DeferredStatus = 'checking' \| 'waiting' \| 'failed' \| 'late'/)
  const rows = readFileSync('src/renderer/src/history/deferred-send.tsx', 'utf8')
  assert.match(rows, /item\.status === 'late' \? tr\('예약 시각이 지나 바로 보냈어요'\)/)
  assert.match(rows, /event\.type === 'queued-late' && event\.accountUid === desktop\.value\?\.activeAccountUid\) controller\.toast\(tr\('예약 시각이 지나 바로 보냈어요'\)\)/)
  const model = readFileSync('src/shared/model.ts', 'utf8')
  assert.match(model, /\| \{ type: 'queued-late'; accountUid: string; chatId: string \}/)
  const index = readFileSync('src/main/index.ts', 'utf8')
  assert.match(index, /queuedLate: chatId => emit\(\{ type: 'queued-late', accountUid: uid, chatId \}\)/)
  // Before the press the time is still refused (D2): the box and the account's check are unchanged.
  assert.match(between(session(), 'private deferredTarget(', 'async sendDeferred('), /scheduleWindow\(request\.scheduledAt\)/)
})

test('Q6: the word in ko · en · ru', () => {
  const table = en as Record<string, string>, rus = ru as Record<string, string>
  assert.equal(table['예약 시각이 지나 바로 보냈어요'], 'The scheduled time had passed, so it was sent right away')
  assert.equal(rus['예약 시각이 지나 바로 보냈어요'], 'Время отправки прошло, поэтому сообщение отправлено сразу')
})

// Review 11:4x: a new 1:1 not made yet with something scheduled shows the field's scheduled button and its list, where it is
// cancelled or tried again — tdesktop shows the toggle whenever the open history has scheduled messages and the person may
// send (HistoryWidget::refreshScheduledToggle, history_widget.cpp:4047-4064 @42f8a36d4, its count watched per history
// :4030-4045); a new user's history is a history there. The list row of the chat stays as it is.
test('11:4x: an open pending direct binds its queue list; the list, cancel and retry answer for it', () => {
  const text = session()
  const history = between(text, '  async history(chatId: string, before?: MessagePosition)', '  // B184: the page after')
  assert.match(history, /if \(!dialog\) \{ this\.watchPendingDeferred\(chatId\); return this\.empty\('error', new ReadFailure\('permission'\)\.message\) \}/)
  const watch = between(text, '  private watchPendingDeferred(', '  // B184: the page after')
  assert.match(watch, /!this\.delivery\.isPendingDirect\(chatId\)/)
  assert.match(watch, /this\.selected/, 'a chat still open elsewhere keeps its list')
  assert.match(watch, /this\.pendingDeferred = chatId; this\.deferred\.bind\(chatId, this\.reader\)/)
  assert.match(between(text, '  private clearHistory(', '  async history('), /this\.deferred\?\.clear\(\); this\.pendingDeferred = null/)
  const list = between(text, 'deferredMessages(): DeferredMessagesSnapshot | null {', 'private queuedSend(')
  assert.match(list, /const chatId = this\.selected\?\.dialog\.summary\.id \?\? this\.pendingDeferred/)
  const cancel = between(text, '  async cancelDeferred(', '  async retryDeferred(')
  assert.match(cancel, /!this\.deferredOpen\(chatId\)/)
  assert.doesNotMatch(cancel, /this\.selected\?\.dialog\.summary\.id !== chatId/)
  const retry = between(text, '  async retryDeferred(', '  private pinLimit(')
  assert.match(retry, /!this\.deferredOpen\(chatId\)/)
  assert.doesNotMatch(retry, /this\.selected\?\.dialog\.summary\.id !== chatId/)
})

test('11:4x: leaving a pending direct whose queue holds something keeps it; the field shows the scheduled button there', () => {
  const leave = between(session(), '  async leavePendingDirect(', '  // B509: what keeps a room with no message a row')
  // 16:2x: and a queue not yet known (the test below holds the line).
  assert.match(leave, /this\.deferred\.snapshot\(chatId\)\?\.items\.length\) return false/)
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /\{!hasText && !editing && \(dialog \|\| pending\) && !secret && <DeferredButton items=\{deferredItems\}/)
})

// Review 16:2x: not yet known is not empty — a pending direct left before its queues first answered is kept (an app
// opened again and the room left at once would otherwise lose what it has scheduled).
test('16:2x: the queue list is known only once each of its queues answered', async () => {
  const { DeferredMessages } = await import('../../src/main/accounts/deferred-messages')
  const answers: Record<string, (rows: Map<string, unknown>) => void> = {}
  const reader = { watch: (target: { query: { structuredQuery: { from: { collectionId: string }[] } } }, _signal: AbortSignal, handlers: { snapshot: (rows: Map<string, unknown>) => void }) => {
    answers[target.query.structuredQuery.from[0]!.collectionId] = handlers.snapshot; return () => {}
  } } as unknown as Parameters<InstanceType<typeof DeferredMessages>['bind']>[1]
  const deferred = new DeferredMessages('me', new AbortController().signal, () => {})
  assert.equal(deferred.heard('chat1'), false, 'not bound')
  deferred.bind('chat1', reader)
  assert.equal(deferred.heard('chat1'), false, 'bound, nothing answered')
  answers.scheduledMessages!(new Map())
  assert.equal(deferred.heard('chat1'), false, 'one queue of two')
  answers.pendingOnlineMessages!(new Map())
  assert.equal(deferred.heard('chat1'), true)
  assert.equal(deferred.heard('chat2'), false, 'another chat')
  deferred.bind('chat2', reader)
  assert.equal(deferred.heard('chat2'), false, 'bound again: not known again')
})

test('16:2x: leaving a pending direct deletes it only when its queue list is known and empty', () => {
  const leave = between(session(), '  async leavePendingDirect(', '  // B509: what keeps a room with no message a row')
  assert.match(leave, /if \(this\.pendingDeferred !== chatId \|\| !this\.deferred\.heard\(chatId\) \|\| this\.deferred\.snapshot\(chatId\)\?\.items\.length\) return false/)
})
