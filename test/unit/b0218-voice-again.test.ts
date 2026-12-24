import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { OutboxPump } from '../../src/main/messaging/outbox'
import { AccountSession } from '../../src/main/accounts/session'
import { DeliveryCommandFailure } from '../../src/main/storage/delivery-client'

// Review 12-01 02:1x ① (2-18 release review R2, 정함(권장)): a voice whose send was queued on this device but answered
// with an error (the screen locked or the account changed in the moment after) is pressed again with the same message id,
// perhaps another way («지금» after «나중에»). The device already holds that id, so it is answered as sent — not as the
// conflict that left the recording unsendable — and a queue document the server already holds under that id is the
// queued send, not a failure. Telegram takes one random id as one message (api_updates.cpp:1597-1605, wasAlready).
type Command = { kind: string; chatId?: string }
function pump(rows: { id: string; chatId: string }[]) {
  const seen: string[] = []
  const outbox = Object.assign(Object.create(OutboxPump.prototype), {
    opening: Promise.resolve(), voiceCaptureAccess: () => {}, publish: async () => { seen.push('publish') }, kick: () => { seen.push('kick') },
    store: async (command: Command) => {
      seen.push(command.kind)
      if (command.kind === 'attachment-known') throw new DeliveryCommandFailure('conflict')
      if (command.kind === 'list') return rows.filter(row => row.chatId === command.chatId)
      throw new Error(`unexpected ${command.kind}`)
    }
  }) as { enqueueVoice(raw: unknown, source: () => Uint8Array, validate: () => void, queued?: unknown): Promise<unknown> }
  return { outbox, seen }
}
const sha = 'a'.repeat(64)
// A recording's id is a version-4 UUID (voiceCaptureTarget).
const v1 = '11111111-1111-4111-8111-111111111111', v2 = '22222222-2222-4222-8222-222222222222'
const voice = { id: v1, chatId: 'c1', duration: 3, sha256: sha, reply: null }

test('V-1 the same voice pressed again another way is answered as already sent, nothing written again', async () => {
  const { outbox, seen } = pump([{ id: v1, chatId: 'c1' }])
  let read = false
  const got = await outbox.enqueueVoice(voice, () => { read = true; return new Uint8Array(1) }, () => {})
  assert.equal(got, 'already')
  assert.equal(read, false, 'the recording is not read again')
  assert.deepEqual(seen.filter(step => step !== 'publish' && step !== 'kick'), ['attachment-known', 'list'])
})

test('V-2 a conflict the device cannot answer for stays an error', async () => {
  const { outbox } = pump([{ id: v2, chatId: 'c1' }])
  await assert.rejects(outbox.enqueueVoice(voice, () => new Uint8Array(1), () => {}), DeliveryCommandFailure)
})

test('V-3 a queue document the server already holds under the id is the queued send', async () => {
  const steps: string[] = []
  let asked = 0
  const session = Object.assign(Object.create(AccountSession.prototype), {
    closed: false, locked: false, connection: 'ready', reader: {}, credentials: { signal: new AbortController().signal },
    queuedCancelled: new Set<string>(), lateQueued: new Set<string>(), events: {},
    deferredCheck: () => ({
      queued: async () => { steps.push('queued'); return asked++ > 0 },
      outcome: async () => { steps.push('outcome'); return null },
      create: async () => { steps.push('create'); throw Object.assign(new Error('exists'), { uncertain: true, code: 6 }) },
      remove: async () => {}
    })
  }) as { writeQueuedAttachment(intent: unknown): Promise<void> }
  const intent = { id: 'v1', chatId: 'c1', queued: { kind: 'scheduled', scheduledAt: Date.now() + 3600000, recipientId: '' },
    wire: { id: 'v1', chatId: 'c1', senderId: 'me', type: 'voice', text: '', mediaUrl: 'gs://b/chat_files/c1/v1.m4a', isSilent: false, isEncrypted: false, protocolVersion: 3, voiceDuration: 3 } }
  await session.writeQueuedAttachment(intent)
  assert.deepEqual(steps, ['queued', 'outcome', 'create', 'queued'])
  // Any other write failure stays one.
  asked = 0; steps.length = 0
  const other = Object.assign(Object.create(AccountSession.prototype), session, {
    deferredCheck: () => ({ queued: async () => false, outcome: async () => null, create: async () => { throw Object.assign(new Error('no'), { uncertain: false, code: 7 }) }, remove: async () => {} })
  }) as { writeQueuedAttachment(intent: unknown): Promise<void> }
  await assert.rejects(other.writeQueuedAttachment(intent))
})

test('V-4 the voice bar says the earlier send stands instead of the new way', () => {
  const voiceBar = readFileSync('src/renderer/src/history/voice-record.tsx', 'utf8')
  assert.equal((voiceBar.match(/const answer = await trackWrite\(window\.morse\.sendVoiceCapture\(accountUid, request, laterAttempt\.current\)\)/g) ?? []).length, 2)
  assert.equal((voiceBar.match(/if \(answer === 'already'\) controller\.toast\(tr\('이미 보낸 음성 메시지입니다\. 처음 고른 방식대로 보냅니다\.'\)\)/g) ?? []).length, 2)
  assert.match(readFileSync('src/shared/model.ts', 'utf8'), /sendVoiceCapture\(accountUid:string,request:import\('\.\/voice-send'\)\.VoiceSendRequest,later\?:import\('\.\/deferred-send'\)\.DeferredWhen\):Promise<'queued'\|'already'>/)
})
