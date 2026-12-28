import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { copiesWritable, copyStateOf, leftForSendNow, writeForwardCopies, type CopyState, type ForwardCopyEntry } from '../../src/main/accounts/scheduled-forward'

// Contract F-forward «검토 정함 19:4x» (iOS self-review S2 · S3, iOS a5ec7ecd leftForSendNow): after a scheduled forward
// failed midway ({partial}) the field keeps the forward; sending it now leaves out what the queue already has, so nothing
// goes twice. A copy the server refused or the person cancelled is not «in»: only what was taken counts.
test('a copy\'s state: taken, to be tried again, closed, or none', () => {
  assert.equal(copyStateOf(null, 'pending', undefined), 'taken', 'in the server\'s queue')
  assert.equal(copyStateOf(null, null, 'sent'), 'taken', 'the server sent it')
  assert.equal(copyStateOf('submitting', null, undefined), 'taken', 'on its way now')
  assert.equal(copyStateOf('unknown', null, undefined), 'retryable')
  assert.equal(copyStateOf('failed', null, undefined), 'retryable')
  assert.equal(copyStateOf('rejected', null, undefined), 'closed')
  assert.equal(copyStateOf(null, 'failed', undefined), 'closed', 'the server refused it (its queue document failed)')
  assert.equal(copyStateOf(null, null, 'rejected'), 'closed', 'refused and its document gone')
  assert.equal(copyStateOf(null, null, null), 'none', 'never landed, or cancelled')
  assert.equal(copyStateOf(null, null, undefined), 'none', 'not asked: never written from here')
})

test('send now leaves out what is taken or to be tried again; closed and none go', () => {
  const states: Record<string, CopyState> = { a: 'taken', b: 'retryable', c: 'closed', d: 'none' }
  assert.deepEqual(leftForSendNow(['a', 'b', 'c', 'd'], id => id, id => states[id]!), ['c', 'd'])
  assert.deepEqual(leftForSendNow(['a', 'b'], id => id, id => states[id]!), [], 'none left: the field empties')
})

test('scheduling again: a closed copy refuses the whole before anything is written; taken skipped, retryable retried', async () => {
  assert.equal(copiesWritable(new Map([['a', 'taken'], ['b', 'none']])), true)
  assert.equal(copiesWritable(new Map([['a', 'taken'], ['b', 'closed']])), false)
  const entries = ['a', 'b', 'c'].map(id => ({ id }) as ForwardCopyEntry), calls: string[] = []
  await writeForwardCopies(entries, new Map<string, CopyState>([['a', 'taken'], ['b', 'retryable'], ['c', 'none']]),
    { retry: async entry => { calls.push(`retry ${entry.id}`) }, submit: async entry => { calls.push(`write ${entry.id}`) } }, new Map())
  assert.deepEqual(calls, ['retry b', 'write c'])
})

test('the session: send now uses the same states, empties the field when none is left; scheduling checks before the text', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  const send = session.slice(session.indexOf('async sendForwardDraft('), session.indexOf('// A message forwarded into rooms'))
  assert.match(send, /const left = leftForSendNow\(read, source => forwardCopyId\(this\.profile\.uid, chatId, held\.key, held\.sourceChatId, source\.message\.id\), id => states\.get\(id\) \?\? 'none'\)/)
  assert.match(send, /if \(!left\.length\) \{\n(?:\s*\/\/[^\n]*\n)?\s*if \(comment\) await this\.delivery\.enqueue\([^\n]*\n\s*this\.forwardDrafts\.clear\(chatId, held\.revision\)/)
  const schedule = session.slice(session.indexOf('async scheduleForwardDraft('), session.indexOf('async cancelDeferred('))
  const checked = schedule.indexOf("if (!copiesWritable(states)) throw new Error(tr('이 전달은 지금 보내기로만 할 수 있습니다.'))"), wrote = schedule.indexOf('await this.writeDeferredText(target, text)\n      const kind')
  assert.ok(checked > 0 && wrote > checked, 'checked before the text is written')
})
