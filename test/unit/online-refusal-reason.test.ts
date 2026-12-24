import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { DeferredMessages } from '../../src/main/accounts/deferred-messages'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import type { FirestoreReader } from '../../src/main/network/firestore-rpc'

// Review 11-24 18:0x (contracts/N-36-scheduled-messages-list.md §1-4 덧 11-24): from the server's 12-01 bundle a refused
// «send when online» receipt (users/{uid}/deferredOutcomes/online_{id}, get only — firestore.rules:1229-1232) carries
// refusalReason — recipientHidden (the peer's last seen hidden from the sender, Telegram's SCHEDULE_STATUS_PRIVATE),
// recipientGone (the peer withdrew) or notDirect — next to the reason old apps read (MorseIOS b4365b1c
// talky-scheduled-online-messages.js:199-208 · :270). The queue document only turns failed (failureReason: the old reason),
// so the row reads its receipt once to know why. No reason, or one this app does not know: as today («보내지 못했어요»).
// The words for each reason follow iOS's draft in §1-4 (not written yet): this file holds the data only.
type Snapshot = (rows: Map<string, FirestoreDocument>) => void
const settle = () => new Promise<void>(resolve => setImmediate(resolve))
function setup(receipts: Record<string, FirestoreDocument | null | Error> = {}) {
  const listeners: Record<string, Snapshot> = {}, gets: string[] = []
  const reader = {
    watch: (target: { query: { structuredQuery: { from: { collectionId: string }[] } } }, _signal: AbortSignal, handlers: { snapshot: Snapshot }) => {
      listeners[target.query.structuredQuery.from[0]!.collectionId] = handlers.snapshot; return () => {}
    },
    getDocument: async (path: string) => {
      gets.push(path)
      const receipt = receipts[path.slice(path.lastIndexOf('/') + 1)]
      if (receipt instanceof Error) throw receipt
      return receipt ?? null
    }
  } as unknown as FirestoreReader
  let changes = 0
  const deferred = new DeferredMessages('me', new AbortController().signal, () => { changes++ })
  deferred.bind('chat1', reader)
  const queue = (collection: string, rows: [id: string, status: string][]): void => {
    listeners[collection]!(new Map(rows.map(([id, status]) => {
      const name = `${documents}/${collection}/${id}`
      return [name, { name, fields: { senderId: { stringValue: 'me' }, chatId: { stringValue: 'chat1' }, status: { stringValue: status }, text: { stringValue: id } } } as unknown as FirestoreDocument]
    })))
  }
  const refusals = () => Object.fromEntries(deferred.snapshot('chat1')!.items.map(item => [`${item.kind}:${item.id}`, item.refusal ?? '-']))
  return { queue, refusals, gets, changes: () => changes }
}
const receipt = (refusalReason?: string): FirestoreDocument => ({ name: 'receipt', fields: { state: { stringValue: 'rejected' }, reason: { stringValue: 'policyRejected' },
  ...(refusalReason ? { refusalReason: { stringValue: refusalReason } } : {}) } } as unknown as FirestoreDocument)

test('a refused online row reads its receipt once and names the reason', async () => {
  const { queue, refusals, gets, changes } = setup({ online_B: receipt('recipientHidden') })
  queue('pendingOnlineMessages', [['B', 'failed']])
  const before = changes()
  await settle()
  assert.deepEqual(gets, [`${documents}/users/me/deferredOutcomes/online_B`])
  assert.deepEqual(refusals(), { 'online:B': 'recipientHidden' })
  assert.ok(changes() > before, 'the list hears it')
  queue('pendingOnlineMessages', [['B', 'failed']]); await settle()
  assert.equal(gets.length, 1, 'once per row')
})

test('each reason the server names; one it does not, or none, or no receipt, or a failed read: as today', async () => {
  const { queue, refusals } = setup({ online_G: receipt('recipientGone'), online_N: receipt('notDirect'), online_U: receipt('somethingNew'), online_O: receipt(),
    online_E: new Error('network') })
  queue('pendingOnlineMessages', [['G', 'failed'], ['N', 'failed'], ['U', 'failed'], ['O', 'failed'], ['M', 'failed'], ['E', 'failed']])
  await settle()
  assert.deepEqual(refusals(), { 'online:G': 'recipientGone', 'online:N': 'notDirect', 'online:U': '-', 'online:O': '-', 'online:M': '-', 'online:E': '-' })
})

test('only refused online rows: a waiting one and a refused scheduled one read nothing', async () => {
  const { queue, refusals, gets } = setup()
  queue('pendingOnlineMessages', [['W', 'pending']])
  queue('scheduledMessages', [['S', 'failed']])
  await settle()
  assert.deepEqual(gets, [])
  assert.deepEqual(refusals(), { 'online:W': '-', 'scheduled:S': '-' })
})

test('the row carries the reason as a type of its own', () => {
  const shared = readFileSync('src/shared/deferred-send.ts', 'utf8')
  assert.match(shared, /export type OnlineRefusal = 'recipientHidden' \| 'recipientGone' \| 'notDirect'/)
  assert.match(shared, /export interface DeferredItem \{[^\n]*refusal\?: OnlineRefusal[^\n]*\}/)
})
