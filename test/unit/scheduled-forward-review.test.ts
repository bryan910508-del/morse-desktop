import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { writeForwardCopies, type CopyState, type ForwardCopyEntry } from '../../src/main/accounts/scheduled-forward'

// Self-review of 100ff05 (reports/desktop/2026-11-19-scheduled-forward.md «덧 6»), CONFIRMED by an independent read:
// A3 — a copy tried again («retryable») whose server answer is «refused» was passed over and the field cleared; it is a
// closed copy, so the forward stops there and goes «지금 보내기» only (contract 19:4x).
test('A3: a retry that finds the copy refused stops the forward; the rest is not written', async () => {
  const entries = ['a', 'b'].map(id => ({ id }) as ForwardCopyEntry), calls: string[] = []
  await assert.rejects(writeForwardCopies(entries, new Map<string, CopyState>([['a', 'retryable'], ['b', 'none']]),
    { retry: async entry => { calls.push(`retry ${entry.id}`); return 'closed' }, submit: async entry => { calls.push(`write ${entry.id}`) } }, new Map()),
    /지금 보내기로만/)
  assert.deepEqual(calls, ['retry a'])
})

test('A1 · A2 · A3: the session retries a copy in its own queue, asks the server\'s queue document, and reports a refusal', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  // A1: a lost copy is tried again in the queue it was written to, not the one chosen now (no «not retryable»).
  assert.match(session, /const own = this\.deferred\.localEntry\(chatId, 'scheduled', entry\.id\) \? 'scheduled' as const : 'online' as const/)
  assert.match(session, /await this\.deferred\.retry\(chatId, own, entry\.id, this\.deferredCheck\(reader, own, entry\.id, this\.deferred\.localEntry\(chatId, own, entry\.id\)!\.fields\)\)/)
  // A3: after the retry, a copy now «rejected» is closed.
  assert.match(session, /return this\.deferred\.localEntry\(chatId, own, entry\.id\)\?\.state === 'rejected' \? 'closed' : 'taken'/)
  // A2: an id written here and not shown is asked of the server's queue (its document and status) before its outcome.
  assert.match(session, /const served = !local && !row && kind \? await this\.queueDocumentStatus\(reader, kind, id\) : null/)
  assert.match(session, /const outcome = !local && !row && !served && kind \? await this\.deferredCheck\(reader, kind, id, \{\}\)\.outcome\(\) : undefined/)
  assert.match(session, /states\.set\(id, copyStateOf\(local, row \?\? served, outcome\)\)/)
})
