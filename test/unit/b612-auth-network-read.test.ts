import assert from 'node:assert/strict'
import { test } from 'node:test'
import { entryNetworkFailure } from '../../src/main/accounts/entry-wait'
import { HistoryReader, JumpFailure } from '../../src/main/accounts/history-reader'
import { AuthenticationFailure, ProofWaiting } from '../../src/main/auth/contracts'
import { FirestoreReader, type ReadCredentials, type WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'

// B612 (reports/desktop/2026-11-13-b612-read.md, review 09:3x): after an hour asleep or away from the network the first
// read renews its token first; with no network that renewal fails as AuthenticationFailure('network')
// (firebase-rest.ts request). A one-time read (query, getDocument) awaited the token outside failure(), so that error
// reached the history as it was: the unread entry did not wait for the network (#5-D) and a jump emptied the room and
// read the newest again (the B597 shape). The token step of a read failing for the network is the network failing, as
// the Firestore SDKs on iOS and Android treat it and as tdesktop's requests wait for their connection.
const chatId = 'chat1', me = 'me', peer = 'peer', base = 1_750_000_000
const failing = (error: unknown): ReadCredentials => ({ signal: new AbortController().signal, authorize: async () => { throw error } })
const reader = (error: unknown): FirestoreReader => {
  const result = new FirestoreReader(failing(error))
  // Nothing may reach the server: the token step fails first.
  ;(result as unknown as { client: unknown }).client = {
    runQuery: () => { throw new Error('reached the server') }, getDocument: () => { throw new Error('reached the server') },
    close: () => {}, getChannel: () => ({ getConnectivityState: () => 2 })
  }
  return result
}

test('(a) a read whose token renewal met no network fails as the network; a refusal stays what it was', async () => {
  for (const [error, code] of [[new AuthenticationFailure('network'), 'network'], [new ProofWaiting(5000, false), 'network'], [new AuthenticationFailure('cancelled'), 'cancelled']] as const) {
    await assert.rejects(reader(error).query(`${documents}/chats/${chatId}`, {}, new AbortController().signal),
      (failure: unknown) => failure instanceof ReadFailure && failure.code === code, `query ${String((error as Error).message)}`)
    await assert.rejects(reader(error).getDocument(`${documents}/chats/${chatId}`, new AbortController().signal),
      (failure: unknown) => failure instanceof ReadFailure && failure.code === code, `getDocument ${String((error as Error).message)}`)
  }
  const revoked = new AuthenticationFailure('revoked')
  await assert.rejects(reader(revoked).query(`${documents}/chats/${chatId}`, {}, new AbortController().signal), (failure: unknown) => failure === revoked)
})

// Self-review 3 M3 · L1 (reports/desktop/2026-11-13-self-review-3.md, review 13:3x): the token still good but the app
// check's proof to renew with no network, its first attempt failed as AuthenticationFailure('app-proof') (the page or the
// exchange did not answer, web-app-proof.ts proofFailureCode) and reached the history as it was — that entry did not wait
// (#5-D); only the reads in the wait after it (ProofWaiting) did. A refused proof (403), and the wait after a refusal,
// are a refusal, not the network.
test('(a2) the app check failing for no answer is the network; a refused one, and its wait, stay what they are', async () => {
  for (const error of [new AuthenticationFailure('app-proof'), new ProofWaiting(5000, false)]) {
    await assert.rejects(reader(error).query(`${documents}/chats/${chatId}`, {}, new AbortController().signal),
      (failure: unknown) => failure instanceof ReadFailure && failure.code === 'network', `query ${error.code}`)
    await assert.rejects(reader(error).getDocument(`${documents}/chats/${chatId}`, new AbortController().signal),
      (failure: unknown) => failure instanceof ReadFailure && failure.code === 'network', `getDocument ${error.code}`)
  }
  for (const error of [new AuthenticationFailure('app-proof-refused'), new ProofWaiting(5000, true)]) {
    await assert.rejects(reader(error).query(`${documents}/chats/${chatId}`, {}, new AbortController().signal), (failure: unknown) => failure === error, `query refused ${error instanceof ProofWaiting}`)
    await assert.rejects(reader(error).getDocument(`${documents}/chats/${chatId}`, new AbortController().signal), (failure: unknown) => failure === error, `getDocument refused ${error instanceof ProofWaiting}`)
  }
})

const doc = (index: number): FirestoreDocument => ({
  name: `${documents}/chats/${chatId}/messages/m${index}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(base + index), nanos: 0 } }, senderId: { stringValue: peer }, text: { stringValue: `m${index}` }, type: { stringValue: 'text' }, status: { stringValue: 'sent' } }
} as unknown as FirestoreDocument)
const dialog = {
  summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount: 0, markedUnread: false,
    readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: { seconds: base + 60, nanoseconds: 0, id: chatId }, topMessageId: 'm60' },
  cutoff: null, participantNames: { [me]: 'me', [peer]: 'peer' }, accountUid: me
} as unknown as ReadDialog
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

// The room's tail (m31–m60) is live; then the network goes, and the token is an hour old.
async function room() {
  const watches: WatchEvents[] = []
  let offline = false
  const real = reader(new AuthenticationFailure('network'))
  const rpc = {
    watch: (_t: unknown, _s: AbortSignal, events: WatchEvents) => { watches.push(events); return () => {} },
    query: (parent: string, query: object, signal: AbortSignal) => offline ? real.query(parent, query, signal) : Promise.resolve([])
  } as unknown as FirestoreReader
  let revision = 0
  const history = new HistoryReader(dialog, rpc, () => {}, () => ++revision, () => false, () => true, () => [], () => null)
  history.start()
  const rows = new Map(Array.from({ length: 30 }, (_, i) => doc(31 + i)).map(row => [row.name, row]))
  watches[0]!.snapshot(rows); watches[0]!.state('ready'); await tick()
  assert.equal(history.snapshot.status, 'ready')
  offline = true
  return history
}

test('(b) a jump whose token renewal met no network keeps the room on screen and says the network (B597)', async () => {
  const history = await room()
  const before = history.snapshot.messages.map(message => message.id)
  await assert.rejects(history.jump(history.snapshot.messages[5]!.position), (failure: unknown) => failure instanceof JumpFailure && failure.code === 'network')
  assert.equal(history.snapshot.status, 'ready', 'not emptied to read the newest again')
  assert.deepEqual(history.snapshot.messages.map(message => message.id), before)
})

test('(c) the unread entry\'s read around meets it as the network, so the entry waits (#5-D)', async () => {
  const history = await room()
  let error: unknown = null
  try { await history.unreadTarget({ at: (base + 10) * 1000, id: 'm10' }, me) } catch (failure) { error = failure }
  assert.ok(error, 'the read failed')
  assert.equal(entryNetworkFailure(error), true, 'jumpUnread answers «wait», not «failed»')
})
