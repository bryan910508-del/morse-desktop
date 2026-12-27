import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AccountSession } from '../../src/main/accounts/session'
import { documents, ReadFailure } from '../../src/main/network/firestore-values'

// Found on the emulators with the server of 1-05 (emu906/check0105.cjs, 12-25), where the tests' own readers had answered as nothing real does.
// firestore.rules let the sender read a queue document by what is in it (resource.data.senderId): one that is not there is refused, not «not found». Asked
// first «is it there already», every photo, file and voice sent at a time failed as unknown, and so did «다시 시도» of a scheduled text that had not arrived.
const refused = (): never => { throw new ReadFailure('permission') }
const at = Date.now() + 3600000
function session(answers: { queue(): unknown; outcome?(): unknown; create?(): void }) {
  const steps: string[] = []
  const reader = { getDocument: async (path: string) => { const place = path.slice(documents.length + 1).split('/')[0]; steps.push(place === 'users' ? 'outcome' : 'queue'); return place === 'users' ? answers.outcome?.() ?? null : answers.queue() },
    createDeferredMessage: async (collection: string) => { steps.push(`create ${collection}`); answers.create?.() }, deleteDeferredMessage: async () => { steps.push('delete') } }
  const owner = Object.assign(Object.create(AccountSession.prototype), { closed: false, locked: false, connection: 'ready', profile: { uid: 'me' }, reader, credentials: { signal: new AbortController().signal }, queuedCancelled: new Set<string>(), lateQueued: new Set<string>(), events: {} })
  return { owner, reader, steps }
}
const intent = (kind: 'scheduled' | 'online') => ({ id: 'v1', chatId: 'c1', queued: { kind, scheduledAt: kind === 'scheduled' ? at : null, recipientId: kind === 'online' ? 'you' : '' },
  wire: { id: 'v1', chatId: 'c1', senderId: 'me', type: 'image', text: '', mediaUrl: 'gs://b/chat_media/c1/v1.jpg', isSilent: false, isEncrypted: false, protocolVersion: 3 } })

test('a photo sent at a time is written: the rules refuse the look for a queue document that is not there yet', async () => {
  for (const [kind, collection] of [['scheduled', 'scheduledMessages'], ['online', 'pendingOnlineMessages']] as const) {
    const { owner, steps } = session({ queue: refused })
    await (owner as { writeQueuedAttachment(value: unknown): Promise<void> }).writeQueuedAttachment(intent(kind)); assert.deepEqual(steps, ['queue', 'outcome', `create ${collection}`])
  }
})

test('one that is there, one the server settled, and an account that may read nothing are told apart as before', async () => {
  const write = (owner: unknown): Promise<void> => (owner as { writeQueuedAttachment(value: unknown): Promise<void> }).writeQueuedAttachment(intent('scheduled'))
  const there = session({ queue: () => ({ name: `${documents}/scheduledMessages/v1`, fields: { status: { stringValue: 'pending' } } }) }); await write(there.owner); assert.deepEqual(there.steps, ['queue'])
  const sent = session({ queue: refused, outcome: () => ({ name: 'x', fields: { state: { stringValue: 'sent' } } }) }); await write(sent.owner); assert.deepEqual(sent.steps, ['queue', 'outcome'])
  const none = session({ queue: refused, outcome: refused }); await assert.rejects(write(none.owner), ReadFailure); assert.deepEqual(none.steps, ['queue', 'outcome'])
  const away = session({ queue: () => { throw new ReadFailure('network') } }); await assert.rejects(write(away.owner), ReadFailure); assert.deepEqual(away.steps, ['queue'])
})

test('a scheduled forward\'s copy that is not in the queue is looked for in the outcomes', async () => {
  const { owner, reader, steps } = session({ queue: refused, outcome: () => ({ name: 'x', fields: { state: { stringValue: 'sent' } } }) })
  Object.assign(owner, { forwardCopiesTried: new Map([['f1', 'scheduled']]), deferred: { localEntry: () => null, rowStatus: () => null } })
  await (owner as { forwardCopyStates(reader: unknown, chatId: string, ids: string[]): Promise<Map<string, unknown>> }).forwardCopyStates(reader, 'c1', ['f1']); assert.deepEqual(steps, ['queue', 'outcome'])
})
