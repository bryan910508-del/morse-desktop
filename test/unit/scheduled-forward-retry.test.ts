import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { copiesWritable, copyStateOf, forwardCopyId, prepareForwardCopies, writeForwardCopies, type CopyState, type ScheduledForwardInput } from '../../src/main/accounts/scheduled-forward'
import { forwardScheduleRequest } from '../../src/shared/deferred-send'
import type { PreparedForwardItem } from '../../src/main/storage/forward-batch-protocol'
import type { ChatMessage } from '../../src/shared/model'

// Contract F-forward «검토 정함 18:0x» (review 18:0x, self-review F4 · F6).
const text = (id: string) => ({ message: { id, kind: 'text', text: `글 ${id}`, version: '1:0' } as unknown as ChatMessage, resources: [] })
function input(over: Partial<ScheduledForwardInput> = {}): ScheduledForwardInput {
  return { uid: 'me', chatId: 'chat1', sourceChatId: 'src1', draftKey: 'run1.7', kind: 'scheduled', scheduledAt: 1_900_000_000_000, recipientId: '', silent: false, drop: null,
    sources: [text('t1'), text('t2')], share: async () => new Map(),
    prepare: async (_step, silent) => [{ kind: 'text', text: '글 t1', isSilent: silent }, { kind: 'text', text: '글 t2', isSilent: silent }] as PreparedForwardItem[],
    still: () => true, ...over }
}

// F4: everything is made and checked before anything is written — the copies are ready, or nothing (the text neither).
test('F4: the copies are made without writing; the session writes the text only after they are all made', async () => {
  const entries = await prepareForwardCopies(input())
  assert.equal(entries.length, 2)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  const body = session.slice(session.indexOf('async scheduleForwardDraft('), session.indexOf('async cancelDeferred('))
  // The text written once the copies are made (only the «all gone» branch of review 18:2x writes it alone, before them).
  const made = body.indexOf('const entries = await prepareForwardCopies('), wroteText = body.indexOf('await this.writeDeferredText(', made), wroteCopies = body.indexOf('await writeForwardCopies(')
  assert.ok(made > 0 && wroteText > made && wroteCopies > wroteText, 'made → text → copies')
  assert.equal((body.match(/await this\.writeDeferredText\(/g) ?? []).length, 2, 'that branch and the made path')
  assert.match(session, /async sendDeferred\(request: DeferredSendRequest\): Promise<'done'> \{\n\s*const target = this\.deferredTarget\(request\)\n\s*await this\.writeDeferredText\(/)
})

test('F4: the request carries the text, so one call writes both — or neither', () => {
  const request = forwardScheduleRequest({ chatId: 'chat1', kind: 'scheduled', scheduledAt: 5, silent: false, text: { messageId: 'A1', text: '안녕', reply: null } })
  assert.deepEqual(request.text, { messageId: 'A1', text: '안녕', reply: null })
  assert.equal(forwardScheduleRequest({ chatId: 'chat1', kind: 'online', scheduledAt: null, silent: false }).text, undefined)
  assert.throws(() => forwardScheduleRequest({ chatId: 'chat1', kind: 'online', scheduledAt: null, silent: false, text: { messageId: 'A1', text: '   ', reply: null } }))
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /window\.morse\.scheduleForwardDraft\(accountUid, \{ chatId, kind, scheduledAt, silent, \.\.\.\(hasText \? \{ text: \{ messageId, text: raw, reply: binding \} \} : \{\}\) \}\)/)
  assert.doesNotMatch(compose.slice(compose.indexOf('async function sendLater('), compose.indexOf('const openSendMenu')), /if \(hasText\) \{\n\s*await trackWrite\(window\.morse\.sendDeferred[\s\S]*if \(forwarding\)/, 'the text is not written on its own before the forward')
})

// F6: a copy's id is fixed by the draft and its original — the same draft scheduled again writes the same ids.
test('F6: fixed ids — the draft (its run and revision) and the original name the copy', async () => {
  const id = forwardCopyId('me', 'chat1', 'run1.7', 'src1', 't1')
  assert.match(id, /^[0-9A-F]{8}-[0-9A-F]{4}-3[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/)
  assert.equal(forwardCopyId('me', 'chat1', 'run1.7', 'src1', 't1'), id)
  assert.notEqual(forwardCopyId('me', 'chat1', 'run1.8', 'src1', 't1'), id)
  assert.notEqual(forwardCopyId('me', 'chat1', 'run2.7', 'src1', 't1'), id, 'a revision counted again after a restart is another draft')
  assert.notEqual(forwardCopyId('me', 'chat1', 'run1.7', 'src1', 't2'), id)
  assert.notEqual(forwardCopyId('me', 'chat2', 'run1.7', 'src1', 't1'), id)
  const [a, b] = [await prepareForwardCopies(input()), await prepareForwardCopies(input())]
  assert.deepEqual(a.map(entry => entry.id), b.map(entry => entry.id))
  const drafts = readFileSync('src/main/accounts/forward-drafts.ts', 'utf8')
  assert.match(drafts, /key: `\$\{this\.run\}\.\$\{revision\}`/)
})

// F6: again after a write failed midway — what the queue holds or the server sent is skipped; a lost one is tried as
// «다시 시도» tries it; the rest is written. (Review 19:4x: where a copy stands is copyStateOf; a refused one is not «in».)
function writer() {
  const calls: string[] = []
  return { calls, w: { retry: async (entry: { id: string }) => { calls.push(`retry ${entry.id}`) }, submit: async (entry: { id: string }) => { calls.push(`write ${entry.id}`) } } }
}
test('F6: again after a failure — taken copies are skipped, a lost one retried, the rest written once', async () => {
  const entries = await prepareForwardCopies(input({ sources: [text('t1'), text('t2'), text('t3')],
    prepare: async () => ['t1', 't2', 't3'].map(id => ({ kind: 'text', text: id, isSilent: false })) as PreparedForwardItem[] }))
  const [one, two, three] = entries.map(entry => entry.id) as [string, string, string]
  const tried = new Map<string, 'scheduled' | 'online'>()
  const first = writer()
  await writeForwardCopies(entries, new Map(), first.w, tried)
  assert.deepEqual(first.calls, [`write ${one}`, `write ${two}`, `write ${three}`])
  assert.deepEqual([...tried.keys()], [one, two, three], 'the ids written here, with their queue')
  const again = writer()
  await writeForwardCopies(entries, new Map<string, CopyState>([[one, copyStateOf(null, 'pending', undefined)], [two, copyStateOf(null, null, 'sent')]]), again.w, tried)
  assert.deepEqual(again.calls, [`write ${three}`])
  const lost = writer()
  await writeForwardCopies(entries, new Map<string, CopyState>([[one, copyStateOf('unknown', null, undefined)], [two, 'taken'], [three, 'taken']]), lost.w, tried)
  assert.deepEqual(lost.calls, [`retry ${one}`])
  assert.equal(copiesWritable(new Map<string, CopyState>([[one, copyStateOf('rejected', null, undefined)]])), false, 'a refused copy is not «in»: the forward goes «지금 보내기» only')
  // Only a copy written here and no longer shown is asked of the server (the first time asks nothing).
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /const served = !local && !row && kind \? await this\.queueDocumentStatus\(reader, kind, id\) : null/)
})
