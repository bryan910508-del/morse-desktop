import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AccountSession } from '../../src/main/accounts/session'

// 2-18 release review (review 11-30 18:0x deep line, tree 7cd4a859 → 452aaa96), the findings that held when read again:
// R1 · M1 · M2 CONFIRMED, R2 CONFIRMED.

test('M1: an open new 1:1 not made yet watches its queue, so leaving it empty removes it again', async () => {
  // 76a0d16c lets leavePendingDirect remove only a pending 1:1 whose queue is watched and known empty; the watch was bound
  // only in history(), which the window never asks for a chat with no room (history-widget.tsx: `if (!dialogExists) return`
  // before its first history). So an empty new 1:1 stayed in the list and in pending_directs (cap 100), and its queue list
  // (9b6616a2) never showed. The window asks for its outgoing snapshot in every chat it opens: that binds it.
  const proto = AccountSession.prototype as unknown as { outgoing(this: unknown, chatId: string): Promise<unknown> }
  const watched: string[] = []
  const owner = { index: new Map(), delivery: { snapshot: async () => ({ revision: 1, items: [] }) }, watchPendingDeferred: (chatId: string) => { watched.push(chatId) } }
  await proto.outgoing.call(owner, 'pending-1')
  assert.deepEqual(watched, ['pending-1'])
  const listed = { ...owner, index: new Map([['chat-1', {}]]) }
  watched.length = 0
  await proto.outgoing.call(listed, 'chat-1')
  assert.deepEqual(watched, [], 'a listed chat watches through its history')
})

test('M2: a queued attachment whose answer was lost can be tried again after its time; one the queue refused cannot', async () => {
  // QUEUE_UNKNOWN (outbox.ts: a lost answer, a read failure, no token) moves on only by «다시 시도», whose write reads the queue
  // and the outcome first and writes a late one as it was (writeQueuedAttachment, Q6). A refused one is checked for time (D2).
  const proto = AccountSession.prototype as unknown as { retryDeferred(this: unknown, chatId: string, kind: string, id: string): Promise<unknown> }
  const retried: string[] = []
  const owner = (reason: string) => ({ delivery: {
    queuedAttachments: () => [{ id: 'm1', state: 'failed', reason, queued: { kind: 'scheduled', scheduledAt: Date.now() - 60_000, recipientId: '' } }],
    retryQueued: async (_chatId: string, id: string) => { retried.push(id) }, retry: async () => {} } })
  await proto.retryDeferred.call(owner('QUEUE_UNKNOWN'), 'c1', 'scheduled', 'm1')
  assert.deepEqual(retried, ['m1'])
  await assert.rejects(proto.retryDeferred.call(owner('QUEUE_REFUSED'), 'c1', 'scheduled', 'm1'))
  assert.deepEqual(retried, ['m1'])
})

test('R1: an attachment\'s or a voice\'s send menu offers «온라인시 보내기» only where the field\'s rule takes it', () => {
  // attachmentSendRows offered it in any chat that is not secret nor Saved Messages; main refuses it outside a 1:1 with one
  // other person, not official, last seen shown (onlineSendRefusal, session.ts deferredTarget) — tdesktop's menu has it only
  // under CanScheduleUntilOnline (history_view_schedule_box.cpp:299-307). A new 1:1 not made yet keeps it (its one peer).
  const rows = readFileSync('src/renderer/src/history/deferred-send.tsx', 'utf8')
  // #142: offered by the window's rule (onlineSendOffered — onlineSendRefusal's person, an exact last seen, not online now).
  assert.match(rows, /import \{ onlineSendOffered \} from '\.\.\/\.\.\/\.\.\/shared\/forward-sheet'/)
  assert.match(rows, /later && !saved && onlineAllowed\(accountUid, chatId\) && \{ label: tr\('온라인시 보내기'\)/)
})

test('R2: a voice whose «later» send was refused can be sent, kept or sent another way again (the same message id)', () => {
  // The first press's request was kept for its retry with the «later» it carried, the menu closed and «보관» off while it
  // waited — a refusal before anything was queued (queuedSend) left the recording unsendable. The id stays (a retry is
  // the same message: the queue knows it); the way to send is chosen again.
  const voice = readFileSync('src/renderer/src/history/voice-record.tsx', 'utf8')
  assert.equal((voice.match(/if \(laterAttempt\.current\) \{ sendAttempt\.current = null; laterAttempt\.current = undefined \}/g) ?? []).length, 2)
})
