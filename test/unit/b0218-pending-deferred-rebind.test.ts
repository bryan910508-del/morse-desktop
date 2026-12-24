import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AccountSession } from '../../src/main/accounts/session'

// 2-18 -13 independent review (11-30 21:3x, M1 gap): the window asks a new 1:1's outgoing list once, when it opens it; if
// the app was locked or had no reader then, its queue watch never bound — the queued list stayed hidden and «다시 시도» ·
// cancel were refused (deferredOpen). The chat the window asked about is remembered and bound once the lock lifts or a new
// reader comes; a chat already listed takes it back.
type Owner = Record<string, unknown>
const proto = AccountSession.prototype as unknown as { outgoing(this: Owner, chatId: string): Promise<unknown>; rebindPendingDeferred?(this: Owner): void }
function owner(): { value: Owner; binds: string[] } {
  const binds: string[] = []
  const value: Owner = { closed: false, locked: true, reader: {}, selected: null, pendingDeferred: null, wantedPending: null, index: new Map(),
    delivery: { isPendingDirect: () => true, snapshot: () => ({ items: [] }) }, deferred: { bind: (chatId: string) => { binds.push(chatId) } } }
  value.watchPendingDeferred = (AccountSession.prototype as unknown as Owner).watchPendingDeferred
  value.rebindPendingDeferred = proto.rebindPendingDeferred
  return { value, binds }
}

test('M1-b a new 1:1 opened while locked binds its queue watch once the lock lifts', async () => {
  assert.equal(typeof proto.rebindPendingDeferred, 'function', 'rebindPendingDeferred')
  const { value, binds } = owner()
  await proto.outgoing.call(value, 'direct_new')
  assert.deepEqual(binds, [])
  value.locked = false
  proto.rebindPendingDeferred!.call(value)
  assert.deepEqual(binds, ['direct_new'])
  proto.rebindPendingDeferred!.call(value)
  assert.deepEqual(binds, ['direct_new'], 'bound once')
})

test('M1-c a listed chat opened after it takes the wish back', async () => {
  const { value, binds } = owner()
  await proto.outgoing.call(value, 'direct_new')
  ;(value.index as Map<string, unknown>).set('listed', {})
  await proto.outgoing.call(value, 'listed')
  value.locked = false
  proto.rebindPendingDeferred!.call(value)
  assert.deepEqual(binds, [])
})

test('M1-d the lock lifting and a new reader try it again', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /if \(!locked\) this\.topicDeletions\.connectionChanged\(\)\n\s*if \(!locked\) this\.rebindPendingDeferred\(\)/)
  assert.match(session, /this\.reader = reader\n\s*this\.rebindPendingDeferred\(\)/)
})
