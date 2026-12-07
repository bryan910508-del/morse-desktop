import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import { status } from '@grpc/grpc-js'
import { AuthenticationFailure } from '../../src/main/auth/contracts'
import { FirestoreReader, type ReadAuthorization, type ReadCredentials } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument } from '../../src/main/network/firestore-values'

// Review 17:4x ① (reports/desktop/2026-11-16-idle-wait-auth.md §3): a one-time read (getDocument, query) checks its
// tokens against serverNow + 60 s (controller.ts:727, firebase-rest.ts:76). When this computer's clock went back after
// the last server answer, or the token was revoked on the server, it sends a token the server refuses: UNAUTHENTICATED,
// read as 'permission' (failure()), and the history's entry ends without the network wait. A watch takes the token anew
// and listens again (firestore-rpc.ts watch `force`), a download renews on its second try (download-media.ts:42 · :95);
// a one-time read now does the same, once: the second refusal is the refusal, and a renewal that meets no network is the
// network (B612).
const path = `${documents}/chats/c1`
const row = { name: path, updateTime: { seconds: '1', nanos: 0 }, fields: { text: { stringValue: 'a' } } }
const refused = { code: status.UNAUTHENTICATED, details: 'expired', message: 'expired' }
const denied = { code: status.PERMISSION_DENIED, details: 'rules', message: 'rules' }
type Answer = { error: typeof refused | null; value?: unknown }

function setup(answers: Answer[], renewal: (force: boolean) => Promise<ReadAuthorization> = async () => ({ idToken: 't', appCheckToken: 'p', expiresAt: 0 })) {
  const forced: boolean[] = [], sent: string[] = []
  const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: async (_signal, force) => { forced.push(force); const value = await renewal(force); return { ...value, idToken: force ? 'renewed' : 'old' } } }
  const reader = new FirestoreReader(credentials)
  let calls = 0
  ;(reader as unknown as { client: unknown }).client = {
    getDocument: (_request: unknown, metadata: { get(key: string): unknown[] }, _options: unknown, callback: (error: unknown, response: unknown) => void) => {
      sent.push(String(metadata.get('authorization')[0]))
      const answer = answers[calls++] ?? { error: refused }
      setImmediate(() => callback(answer.error, answer.value ?? null))
      return { cancel: () => {} }
    },
    runQuery: (_request: unknown, metadata: { get(key: string): unknown[] }) => {
      sent.push(String(metadata.get('authorization')[0]))
      const answer = answers[calls++] ?? { error: refused }
      const stream = Object.assign(new EventEmitter(), { cancel: () => {} })
      setImmediate(() => {
        if (answer.error) { stream.emit('error', answer.error); return }
        stream.emit('data', { document: answer.value }); stream.emit('end')
      })
      return stream
    },
    close: () => {}, getChannel: () => ({ getConnectivityState: () => 2 })
  }
  return { reader, forced, sent, calls: () => calls }
}

test('① getDocument refused UNAUTHENTICATED renews the token once and reads again; refused twice is the refusal', async () => {
  const once = setup([{ error: refused }, { error: null, value: row }])
  const doc = await once.reader.getDocument(path, new AbortController().signal) as FirestoreDocument
  assert.equal(doc.name, path, 'the second read, with the renewed token, answers')
  assert.deepEqual(once.forced, [false, true], 'the token is taken anew, not the one the server refused')
  assert.deepEqual(once.sent, ['Bearer old', 'Bearer renewed'], 'the second read carries the renewed token')
  const twice = setup([{ error: refused }, { error: refused }])
  await assert.rejects(twice.reader.getDocument(path, new AbortController().signal), (failure: unknown) => failure instanceof ReadFailure && failure.code === 'permission')
  assert.equal(twice.calls(), 2, 'once more, not a loop')
  const rules = setup([{ error: denied }])
  await assert.rejects(rules.reader.getDocument(path, new AbortController().signal), (failure: unknown) => failure instanceof ReadFailure && failure.code === 'permission')
  assert.deepEqual(rules.forced, [false], 'the rules refusing is not the token: no renewal')
  const offline = setup([{ error: refused }], async force => { if (force) throw new AuthenticationFailure('network'); return { idToken: 't', appCheckToken: 'p', expiresAt: 0 } })
  await assert.rejects(offline.reader.getDocument(path, new AbortController().signal), (failure: unknown) => failure instanceof ReadFailure && failure.code === 'network', 'the renewal met no network: the network (B612)')
})

test('① query refused UNAUTHENTICATED renews the token once and reads again; refused twice is the refusal', async () => {
  const once = setup([{ error: refused }, { error: null, value: row }])
  const rows = await once.reader.query(`${documents}/chats/c1`, {}, new AbortController().signal)
  assert.deepEqual(rows.map(item => item.name), [path])
  assert.deepEqual(once.forced, [false, true])
  assert.deepEqual(once.sent, ['Bearer old', 'Bearer renewed'])
  const twice = setup([{ error: refused }, { error: refused }])
  await assert.rejects(twice.reader.query(`${documents}/chats/c1`, {}, new AbortController().signal), (failure: unknown) => failure instanceof ReadFailure && failure.code === 'permission')
  assert.equal(twice.calls(), 2)
  const rules = setup([{ error: denied }])
  await assert.rejects(rules.reader.query(`${documents}/chats/c1`, {}, new AbortController().signal), (failure: unknown) => failure instanceof ReadFailure && failure.code === 'permission')
  assert.deepEqual(rules.forced, [false])
  const offline = setup([{ error: refused }], async force => { if (force) throw new AuthenticationFailure('network'); return { idToken: 't', appCheckToken: 'p', expiresAt: 0 } })
  await assert.rejects(offline.reader.query(`${documents}/chats/c1`, {}, new AbortController().signal), (failure: unknown) => failure instanceof ReadFailure && failure.code === 'network')
})
