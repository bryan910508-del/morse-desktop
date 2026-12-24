import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as deferred from '../../src/shared/deferred-send'
import type { DeferredItem } from '../../src/shared/deferred-send'

// Night queue 11-26 Desktop 1 (post-launch-list 11-25 18:37, iOS lateMessageIds): «예약 시각이 지나 바로 보냈어요» is a
// note on a row the server's queue still holds as waiting. It must not outlive the row's own state: (a) a refusal the
// server records (the queue document's status failed) shows as failed, (b) a cancel — also while the queue write is in
// flight — and (c) dropping a failed row take the id away.
const session = () => readFileSync('src/main/accounts/session.ts', 'utf8')
const between = (text: string, from: string, to: string) => text.slice(text.indexOf(from), text.indexOf(to))
// Read off the module so the red build runs and each case fails on its own.
const withLate = (items: DeferredItem[], late: ReadonlySet<string>): DeferredItem[] =>
  (deferred as unknown as { withLate: (items: DeferredItem[], late: ReadonlySet<string>) => DeferredItem[] }).withLate(items, late)
const row = (id: string, status: DeferredItem['status']): DeferredItem => ({ id, kind: 'scheduled', text: '', scheduledAt: 1, status, retry: false })

test('a waiting row this device wrote late reads «바로 보냈어요»; one not written late is unchanged', () => {
  const items = withLate([row('a', 'waiting'), row('b', 'waiting')], new Set(['a']))
  assert.deepEqual(items.map(item => item.status), ['late', 'waiting'])
})

test('(a) a late row the server refused stays failed — the note never hides a refusal', () => {
  const items = withLate([row('a', 'failed'), row('b', 'checking')], new Set(['a', 'b']))
  assert.deepEqual(items.map(item => item.status), ['failed', 'checking'])
})

test('no late ids: the list as the queue gave it', () => {
  const items = [row('a', 'waiting')]
  assert.equal(withLate(items, new Set()), items)
})

test('the account lists through withLate', () => {
  const list = between(session(), 'deferredMessages(): DeferredMessagesSnapshot | null {', 'private queuedSend(')
  assert.match(list, /withLate\(held\.items, this\.lateQueued\)/)
  assert.doesNotMatch(list, /status: 'late' as const/)
})

test('(b) (c) a cancel or a failed row dropped takes the id away', () => {
  const cancel = between(session(), 'async cancelDeferred(', 'async retryDeferred(')
  assert.match(cancel, /this\.lateQueued\.delete\(messageId\)/)
  assert.ok(cancel.indexOf('this.lateQueued.delete(messageId)') < cancel.indexOf('this.delivery.queuedAttachments(chatId)'))
})

test('(b) cancelled while the queue write was in flight: taken away, neither noted late nor announced', () => {
  const write = between(session(), 'private async writeQueuedAttachment(', 'private readonly queuedCancelled')
  assert.match(write, /if \(this\.queuedCancelled\.delete\(intent\.id\)\) \{ await reader\.deleteDeferredMessage\(deferredCollections\[queued\.kind\], intent\.id, this\.credentials\.signal\)\.catch\(\(\) => \{\}\); return \}/)
  assert.ok(write.indexOf('this.queuedCancelled.delete(intent.id)') < write.indexOf('this.lateQueued.add(intent.id)'))
})
