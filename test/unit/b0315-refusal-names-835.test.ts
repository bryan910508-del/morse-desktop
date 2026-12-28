import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'
import { test, type TestContext } from 'node:test'
import { ChannelMembershipApi } from '../../src/main/api/channel-membership'
import { failureFromBody } from '../../src/main/auth/firebase-rest'
import { OutboxPump } from '../../src/main/messaging/outbox'
import { deliveryReason } from '../../src/main/messaging/text-identity'
import { uploadAttachment, UploadFailure } from '../../src/main/network/media-upload-api'
import type { StoredIntent } from '../../src/main/storage/delivery-protocol'
import type { UploadDescriptor } from '../../src/main/storage/upload-protocol'

// #835 · #838 (reports/server/2026-12-24-835-836-refusal-names.md): from 2-02 the server names why it refuses, in details.reason. Each name has its
// own words; an answer without one — the server before that — says only that it was not sent, as a block does (#906), and the log keeps the answer.
const auth = { signal: new AbortController().signal, storageScope: 's:1', authorize: async () => ({ idToken: 'i', appCheckToken: 'a', expiresAt: Date.now() + 3600000 }) }
const refusal = (reason: string, status = 'PERMISSION_DENIED') => ({ error: { status, message: 'x', ...(reason ? { details: { reason } } : {}) } })
// Storage says no more than an answer to come: what is asked here is the server's own functions.
async function answering<T>(answer: () => Response, work: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch
  globalThis.fetch = (async (url: string, init?: { signal?: AbortSignal }) => String(url).startsWith('https://firebasestorage.')
    ? new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true })) : answer()) as typeof fetch
  try { return await work() } finally { globalThis.fetch = real }
}
const said = (work: Promise<unknown>): Promise<string> => work.then(() => 'done', (error: Error) => error.message)

test('a: an inquiry room says of «blocked» and «gone» only that it was not sent (#906; send-suspension.test.ts runs its queue)', () => {
  assert.equal(deliveryReason('PEER_UNAVAILABLE'), '보내지 못했어요')
})

const bytes = Buffer.from('a small picture')
const upload = { id: 'up1', name: 'p.jpg', kind: 'image', size: bytes.length, chatId: 'c1', contentType: 'image/jpeg', path: 'chat_media/c1/me/up1.jpg',
  sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('base64'), session: null } as UploadDescriptor
const refusedUpload = (reason: string): Promise<string> => answering(() => new Response(JSON.stringify(refusal(reason)), { status: 403 }),
  () => uploadAttachment(auth as never, 'me', upload, bytes, async () => {}, () => {}, new AbortController().signal).then(() => 'done', (error: UploadFailure) => error.reason))

test('b: a refused photo or file says what a refused text says; without a name, only that it was not sent (#906)', async () => {
  for (const reason of ['BLOCKED', 'PEER_GONE', 'NOT_PARTICIPANT', 'POSTING_RESTRICTED', 'ACCOUNT_BANNED', 'CHAT_RESTRICTED', 'READ_ONLY_CHAT', 'MESSAGE_PRIVACY']) assert.equal(await refusedUpload(reason), reason)
  assert.equal(await refusedUpload(''), 'upload-permission'); assert.equal(await refusedUpload('SOMETHING_NEW'), 'upload-permission')
  assert.equal(deliveryReason('upload-permission'), '보내지 못했어요'); assert.equal(deliveryReason('upload-permission'), deliveryReason('BLOCKED'), 'a block has no words of its own')
})

test('b: what the message does not tell is in the log: the answer\'s status and a name this build does not know, and nothing where the message tells it', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'refused-')), before = app.getPath; app.getPath = () => folder
  const lines = (): string[] => { try { return readFileSync(join(folder, 'connection-check.log'), 'utf8').trim().split('\n').map(line => JSON.parse(line) as { step: string; detail: string }).filter(line => line.step === 'retry').map(line => line.detail) } catch { return [] } }
  try {
    for (const reason of ['', 'a person’s name', 'BLOCKED', 'NAMED_LATER']) await refusedUpload(reason)
    await until(() => Boolean(lines().at(-1)?.endsWith('NAMED_LATER')), 'the last line')
    // The log is one queue, written in order: the lines of the test before may still be going out ahead of these three.
    assert.deepEqual(lines().slice(-3), ['upload prepare answered callable/PERMISSION_DENIED', 'upload prepare answered callable/PERMISSION_DENIED', 'upload prepare answered callable/PERMISSION_DENIED/NAMED_LATER'])
  } finally { app.getPath = before; rmSync(folder, { recursive: true, force: true }) }
})

// The real queue on rows in memory, as rooms-at-once-427.test.ts runs it, with an attachment to put up.
function queue(t: TestContext) {
  const rows: StoredIntent[] = [], dialogs = new Map([['c1', { id: 'c1', kind: 'direct', participantUids: ['me', 'you'], composeAccess: true, canSend: true }]])
  const pump = new OutboxPump('me', '/nowhere', { ...auth, sender: { ready: true, send: async () => ({}) } } as never, new Promise<void>(() => {}),
    () => ({ ready: true, dialogs, reader: { query: async () => [] } }) as never, () => {}, () => {})
  const inner = pump as unknown as Record<string, unknown> & { kick(): void; frame(chatId: string, rows: StoredIntent[], revision: number): { items: { state: string; reason: string; retryable: boolean }[] } }
  inner.opening = Promise.resolve(); inner.initialized = true
  inner.repository = { async call(command: { kind: string; id: string; state: StoredIntent['state']; reason: string }) {
    const row = rows.find(item => item.id === command.id)
    if (command.kind === 'list') return rows.map(item => ({ ...item }))
    if (command.kind === 'upload-source') return new Uint8Array(bytes)
    if (command.kind === 'state' && row) { row.state = command.state; row.reason = command.reason }
    return []
  }, close: async () => {} }
  rows.push({ id: 'm1', chatId: 'c1', sequence: 1, state: 'uploading', reason: '', createdAt: 1, parts: [{ index: 0, upload }], wire: { id: 'm1', chatId: 'c1', senderId: 'me', type: 'image' } } as unknown as StoredIntent)
  t.after(() => pump.close(false))
  return { rows, inner, shown: () => inner.frame('c1', rows, 1).items[0]! }
}
const until = async (ready: () => boolean, what: string): Promise<void> => { const began = Date.now(); while (!ready()) { if (Date.now() - began > 20000) throw new Error(what); await new Promise(resolve => setTimeout(resolve, 2)) } }

test('b: «다시 보내기» is offered on a refused photo where a text has it, and not for a deleted account', async t => {
  for (const [reason, again] of [['BLOCKED', true], ['NOT_PARTICIPANT', true], ['POSTING_RESTRICTED', true], ['', true], ['PEER_GONE', false], ['CHAT_RESTRICTED', false]] as const) {
    await answering(() => new Response(JSON.stringify(refusal(reason)), { status: 403 }), async () => {
      const q = queue(t); q.inner.kick(); await until(() => q.rows[0]!.state === 'upload-failed', reason)
      const shown = q.shown(); assert.equal(shown.state, 'upload-failed'); assert.equal(shown.retryable, again, reason || 'no name'); assert.equal(shown.reason, deliveryReason(reason || 'upload-permission'))
    })
  }
})

test('a photo refused for the account\'s suspension waits for its end and goes by itself, as a text does', async t => {
  let suspended = true, asked = 0
  await answering(() => { asked++; return new Response(JSON.stringify(refusal(suspended ? 'SUSPENDED' : 'BLOCKED')), { status: 403 }) }, async () => {
    const q = queue(t), kick = q.inner.kick.bind(q.inner); let read = 0, kicks = 0; q.inner.kick = () => { kicks++; kick() }
    q.inner.suspension = { refresh: async () => { read++; q.inner.kick(); await new Promise(resolve => setTimeout(resolve, 150)) }, resumeDelay: () => 400 }
    const began = Date.now(); q.inner.kick(); await until(() => q.rows[0]!.state === 'upload-failed', 'refused')
    assert.equal(read, 1, 'the end is read'); assert.ok(kicks < 10, `written to meanwhile, the queue rests until it is read: ${kicks}`); const shown = q.shown()
    assert.deepEqual([shown.state, shown.reason, shown.retryable], ['uploading', '현재 계정의 전송이 제한되어 있어요.', false], 'the clock, and why')
    suspended = false; await until(() => asked === 2, 'goes again'); assert.ok(Date.now() - began >= 400, 'not before the end')
    await until(() => q.rows[0]!.state === 'upload-failed' && q.rows[0]!.reason === 'BLOCKED', 'the next answer is told as itself')
  })
})

test('c: a channel invitation that is over or not there says so; without a name, what it said', async () => {
  const joined = (reason: string, code: string | undefined, isActive = true): Promise<string> => answering(() => new Response(JSON.stringify(refusal(reason)), { status: 403 }), async () => {
    const doc = { name: 'x', fields: { channelId: { stringValue: 'ch1' }, isActive: { booleanValue: isActive } } }
    return said(new ChannelMembershipApi('me', auth as never, () => {}, () => ({ getDocument: async () => doc, close: () => {} }) as never).join('ch1', code))
  })
  for (const reason of ['INVITE_EXPIRED', 'INVITE_INVALID']) assert.equal(await joined(reason, 'code1'), '이 초대 링크는 더 이상 쓸 수 없어요. 채널 소유자에게 새 링크를 받아 주세요.')
  assert.equal(await joined('', 'code1'), '채널을 구독할 수 없어요. 채널이 없어졌거나 구독이 제한됐어요.')
  assert.equal(await joined('', 'code1', false), '초대 링크를 열지 못했어요. 링크를 다시 확인해 주세요.')
  assert.equal(await joined('', undefined), '채널을 구독할 수 없어요. 채널이 없어졌거나 구독이 제한됐어요.')
})

test('d: a device with all its accounts made, and one with too many today, are two answers; without a name, the two there were', () => {
  const made = (reason: string, status: string, http: number, kind: 'creation' | 'plain' = 'creation') => failureFromBody(refusal(reason, status), http, kind)
  assert.equal(made('DEVICE_ACCOUNTS_USED_UP', 'PERMISSION_DENIED', 403).message, '이 기기에서 만들 수 있는 계정을 모두 만들었어요. 이미 있는 계정은 복구 코드로 로그인해 주세요.')
  assert.equal(made('DEVICE_ACCOUNTS_TODAY', 'RESOURCE_EXHAUSTED', 429).message, '이 기기에서는 오늘 계정을 더 만들 수 없어요. 내일 다시 시도해 주세요.')
  assert.equal(made('', 'PERMISSION_DENIED', 403).code, 'account-limit'); assert.equal(made('', 'RESOURCE_EXHAUSTED', 429).code, 'rate-limited')
})
