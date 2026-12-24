import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ForwardDrafts } from '../../src/main/accounts/forward-drafts'
import { AccountSession } from '../../src/main/accounts/session'
import type { ForwardMediaSource } from '../../src/main/media/forward-media'

// #654 · #655 (review 12-24): a forward sent from a chat's field while its pictures are being fetched. Another chat opened meanwhile threw it
// away, and × on its bar, which looks like a cancel, did not stop it. The session's own methods, over what they read and write.
interface Session {
  sendForwardDraft(chatId: string, id: string): Promise<void>; clearForwardDraft(chatId: string): void; moveForwardDraft(from: string, to: string): unknown
  clearHistory(status?: string): void; clearVisible(status: string): void; forwardDrafts: ForwardDrafts; forwardPreparation: unknown
}
const text = { message: { id: 'm1', kind: 'text', text: '안녕', version: '1:0', position: { seconds: 1, nanoseconds: 0, id: 'm1' } }, resources: [] } as unknown as ForwardMediaSource
const idle = (): unknown => new Proxy(() => idle(), { get: (_target, key) => key === 'then' ? undefined : idle() })
function session(reads: Promise<ForwardMediaSource[]> = Promise.resolve([text])) {
  const queued: string[] = [], steps = { fetched: (): void => {}, committing: (): void => {}, stored: (): void => {} }
  const fetching = new Promise<void>(resolve => { steps.fetched = resolve }), storing = new Promise<void>(resolve => { steps.stored = resolve })
  const own: Record<string, unknown> = {
    closed: false, locked: false, reader: null, selected: null, forwardPreparation: null, draftSend: null, forwardBusy: false, profile: { uid: 'me' }, credentials: { signal: new AbortController().signal }, list: [], index: new Map(),
    forwardDrafts: new ForwardDrafts(() => {}), events: { forwardProgress: () => {}, changed: () => {}, history: () => {} }, viewed: new Map(), keptHistories: new Map(), syncPresence: () => {}, stopTyping: () => {}, cancelSearch: () => {}, dropRoomMedia: () => {},
    forwardDestination: (id: string) => ({ chatId: id }), readForwardDraft: () => reads, forwardStickerReference: null, forwardShare: () => undefined,
    delivery: { pause: () => {}, discardAttachment: () => {}, historyClosed: () => {}, enqueueForwardBatch: async (request: { targets: { chatId: string }[] }, prepare: () => Promise<unknown>, validate: () => void, committing: () => void) => {
      validate(); await fetching; await prepare(); validate(); committing(); steps.committing(); await storing; queued.push(...request.targets.map(target => target.chatId)) } } }
  const base = Object.create(AccountSession.prototype) as object
  for (const [key, value] of Object.entries(own)) Object.defineProperty(base, key, { value, writable: true, configurable: true })
  const value = new Proxy(base, { get: (target, key, receiver) => key in target ? Reflect.get(target, key, receiver) : idle() }) as unknown as Session
  value.forwardDrafts.set('b', { sourceChatId: 'a', sources: [{ chatId: 'a', messageId: 'm1', version: '1:0' }], items: [] })
  return { value, queued, steps }
}
const turn = (): Promise<void> => new Promise(resolve => setImmediate(resolve))

test('#654 another chat opened while the copies are made: they go all the same, and the field empties', async () => {
  const { value, queued, steps } = session(), sent = value.sendForwardDraft('b', 'op1')
  await turn(); assert.ok(value.forwardPreparation, 'being prepared')
  value.clearHistory(); steps.fetched(); steps.stored(); await sent
  assert.deepEqual(queued, ['b']); assert.equal(value.forwardDrafts.get('b'), null)
})

test('#654 the list gone (signed out, access lost) still stops it, and its forward stays in the field', async () => {
  const { value, queued, steps } = session(), sent = value.sendForwardDraft('b', 'op1')
  await turn(); value.clearVisible('error'); steps.fetched(); steps.stored()
  await assert.rejects(sent); assert.deepEqual(queued, []); assert.ok(value.forwardDrafts.get('b'))
})

test('#655 × while it is being prepared: nothing is sent, and nothing is said to have failed', async () => {
  const { value, queued, steps } = session(), sent = value.sendForwardDraft('b', 'op1')
  await turn(); value.clearForwardDraft('b'); steps.fetched(); steps.stored(); await sent
  assert.deepEqual(queued, []); assert.equal(value.forwardDrafts.get('b'), null); assert.equal(value.forwardPreparation, null)
})

test('#655 × while its messages are still being read, and «받는 이 바꾸기», stop it as well', async () => {
  let read = (_value: ForwardMediaSource[]): void => {}
  const early = session(new Promise(resolve => { read = resolve })), first = early.value.sendForwardDraft('b', 'op1')
  early.value.clearForwardDraft('b'); read([text]); early.steps.fetched(); early.steps.stored(); await first; assert.deepEqual(early.queued, [])
  const moved = session(), second = moved.value.sendForwardDraft('b', 'op1')
  await turn(); moved.value.moveForwardDraft('b', 'c'); moved.steps.fetched(); moved.steps.stored(); await second
  assert.deepEqual(moved.queued, []); assert.ok(moved.value.forwardDrafts.get('c'))
})

test('#655 × when the copies are already being written, another chat\'s ×, and a new forward put in the field do not stop it', async () => {
  const late = session(), committing = new Promise<void>(resolve => { late.steps.committing = resolve }), first = late.value.sendForwardDraft('b', 'op1')
  late.steps.fetched(); await committing; late.value.clearForwardDraft('b'); late.steps.stored(); await first; assert.deepEqual(late.queued, ['b'])
  const other = session(), second = other.value.sendForwardDraft('b', 'op1')
  await turn(); other.value.clearForwardDraft('c'); other.value.forwardDrafts.set('b', { sourceChatId: 'a', sources: [], items: [] }); other.value.clearForwardDraft('b')
  other.steps.fetched(); other.steps.stored(); await second; assert.deepEqual(other.queued, ['b'])
})
