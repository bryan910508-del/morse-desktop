import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { GroupApi, type GroupSources } from '../../src/main/api/groups'
import { OutboxPump } from '../../src/main/messaging/outbox'
import type { GroupLeaveRequest } from '../../src/shared/group-leave'

// #841: a room this account was taken out of, or one deleted, takes the messages still waiting to go with it. That was done
// without a word; now it is said, once, with the room's name and how many.
const settled = () => new Promise(resolve => setTimeout(resolve, 5))

function pump(dropped: { chatId: string; count: number }[] | null) {
  const said: [string, number][] = [], dialogs = new Map<string, unknown>()
  const auth = { signal: new AbortController().signal, storageScope: 'test', sender: { ready: false } }
  const value = new OutboxPump('me', '/nowhere', auth as never, new Promise<void>(() => {}),
    () => ({ ready: true, dialogs, reader: { query: async () => [] } }) as never, () => {}, () => {}, undefined, undefined, undefined,
    (title, count) => { said.push([title, count]) })
  const inner = value as unknown as Record<string, unknown>
  inner.opening = Promise.resolve(); inner.initialized = true
  inner.repository = { call: async (command: { kind: string }) => command.kind === 'prune' ? dropped?.splice(0) ?? null : [], close: async () => {} }
  const list = (...rooms: [string, string][]): void => { dialogs.clear(); for (const [id, title] of rooms) dialogs.set(id, { id, title, kind: 'group', participantUids: ['me'], composeAccess: true, canSend: true }) }
  return { value, said, list }
}

test('the room\'s name, as last listed, and how many of its messages went with it', async () => {
  const dropped: { chatId: string; count: number }[] = []
  const { value, said, list } = pump(dropped)
  list(['a', '등산 모임'], ['b', '가족']); value.resume(); await settled()
  assert.deepEqual(said, [])
  dropped.push({ chatId: 'a', count: 2 }); list(['b', '가족']); value.resume(); await settled()
  assert.deepEqual(said, [['등산 모임', 2]])
  value.resume(); await settled()
  assert.equal(said.length, 1, 'once')
  dropped.push({ chatId: 'never-listed', count: 1 }); value.resume(); await settled()
  assert.deepEqual(said[1], ['', 1], 'a room gone while the app was closed has no name here')
  await value.close(false)
})

test('a room the person leaves is not told of; one they could not leave is again', async () => {
  const dropped: { chatId: string; count: number }[] = []
  const { value, said, list } = pump(dropped)
  list(['a', '등산 모임']); value.resume(); await settled()
  value.leavingChat('a', true); dropped.push({ chatId: 'a', count: 2 }); list(); value.resume(); await settled()
  assert.deepEqual(said, [])
  value.leavingChat('a', false); dropped.push({ chatId: 'a', count: 1 }); value.resume(); await settled()
  assert.deepEqual(said, [['등산 모임', 1]])
  await value.close(false)
})

test('a leave that fails is no longer one', async () => {
  const marks: [string, boolean][] = []
  const sources = { create: () => {}, members: () => {}, leave: () => {}, removal: () => {}, leaving: (chatId: string, leaving: boolean) => { marks.push([chatId, leaving]) } } as GroupSources
  const api = new GroupApi('me', { signal: new AbortController().signal } as never, () => { throw new Error('offline') }, sources)
  await assert.rejects(api.leave({ chatId: 'a' } as GroupLeaveRequest))
  await settled()
  assert.deepEqual(marks, [['a', true], ['a', false]])
})

test('only messages known not to have gone are counted', () => {
  const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  const count = /"(SELECT COUNT\(\*\) AS count FROM intents WHERE chat_id=\? AND wire IS NOT NULL[^"]*)"/.exec(worker)?.[1]
  assert.ok(count)
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE intents (id TEXT, chat_id TEXT, wire TEXT, state TEXT)')
  const add = db.prepare('INSERT INTO intents VALUES(?,?,?,?)')
  for (const [state, wire] of [['queued', '{}'], ['uploading', '{}'], ['upload-failed', '{}'], ['failed', '{}'], ['uncertain', '{}'], ['revoking', '{}'], ['done', null], ['discarded', null]] as const) add.run(state, 'a', wire, state)
  add.run('other', 'b', '{}', 'queued')
  assert.equal((db.prepare(count!).get('a') as { count: number }).count, 4, 'not one that may have arrived, nor one taken back')
  // Counted before the rows are emptied.
  const prune = worker.slice(worker.indexOf("case 'prune': {"), worker.indexOf('})(); return dropped'))
  assert.ok(prune.indexOf('SELECT COUNT(*)') > 0 && prune.indexOf('SELECT COUNT(*)') < prune.indexOf("state='discarded'"))
  db.close()
})

test('the name stays off the lock screen', () => {
  const index = readFileSync('src/main/index.ts', 'utf8')
  assert.match(index, /droppedWithChat: \(title, count\) => sayWhenShown\(title && !appLock\?\.locked \? tr\('«\{0\}» 대화가 없어져, 보내지 못한 메시지 \{1\}개를 지웠어요\.', \[title, count\]\)/)
})
