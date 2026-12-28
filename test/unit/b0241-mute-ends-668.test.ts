import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { ChatFlags } from '../../src/main/accounts/chat-flags'
import { DialogPreferenceWatch } from '../../src/main/accounts/dialog-preference-watch'
import * as sends from '../../src/main/accounts/dialog-preference-sends'
import { executeChatFlag, type ChatFlagCommand } from '../../src/main/storage/chat-flag-table'
import { documents } from '../../src/main/network/firestore-values'
import type { DialogSummary } from '../../src/shared/model'

import { dialogPreferenceWrites, preferenceState } from '../../src/main/network/dialog-preference-write'
// #668 (review 12-24): «1시간 동안» ended only by the account's document. Chosen without a line, or for a secret chat, there was no such document
// and the chat stayed muted for good, with nothing said.
const start = 1_800_000_000, hour = 3600
function device() {
  const db = new Database(':memory:'), now = { value: start * 1000 }, timers: { run: () => void; at: number; off: boolean }[] = []
  db.exec('CREATE TABLE chat_flags (chat_id TEXT PRIMARY KEY, muted INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0, category TEXT, silent INTEGER NOT NULL DEFAULT 0, muted_until INTEGER NOT NULL DEFAULT 0)')
  const store = async (command: ChatFlagCommand): Promise<unknown> => executeChatFlag(db, command)
  const open = (): ChatFlags => new ChatFlags(store as never, () => {}, () => now.value, (run, ms) => { const timer = { run, at: now.value + ms, off: false }; timers.push(timer); return () => { timer.off = true } })
  const pass = async (seconds: number): Promise<void> => { now.value += seconds * 1000; for (const timer of timers.splice(0)) { if (timer.off) continue; if (timer.at <= now.value) timer.run(); else timers.push(timer) }; await new Promise(resolve => setImmediate(resolve)) }
  return { db, now, open, pass, rows: () => db.prepare('SELECT chat_id, muted, muted_until FROM chat_flags').all() }
}
const muted = (flags: ChatFlags, id = 'c1'): boolean => { const room = { id } as DialogSummary; flags.apply(room); return room.muted! }

test('#668 a mute for an hour ends after the hour by itself, and is gone from the device', async () => {
  const { open, pass, rows } = device(), flags = open()
  await flags.set('c1', { muted: true, mutedUntil: start + hour } as never); assert.equal(muted(flags), true)
  await pass(hour - 10); assert.equal(muted(flags), true)
  await pass(12); assert.equal(muted(flags), false); assert.deepEqual(rows(), [])
})

test('#668 the app closed meanwhile, it is over at the next start; one for ever after it has no end', async () => {
  const { open, pass, now } = device(), flags = open(); await flags.set('c1', { muted: true, mutedUntil: start + hour } as never); flags.close()
  now.value += 2 * hour * 1000; const next = open(); next.load(); await new Promise(resolve => setImmediate(resolve)); assert.equal(muted(next), false)
  await next.set('c1', { muted: true, mutedUntil: start + 3 * hour } as never); await next.set('c1', { muted: true })
  await pass(9 * hour); assert.equal(muted(next), true)
  await next.set('c1', { archived: true }); await pass(9 * hour); assert.equal(muted(next), true)
})

test('#668 the end another device chose comes with the document', () => {
  const applied: unknown[] = [], watch = new DialogPreferenceWatch('me', { signal: new AbortController().signal } as never, () => { throw new Error('offline') }, (id, patch) => { applied.push([id, patch]) }, () => start * 1000, () => () => {})
  const receive = (until: string): void => (watch as unknown as { receive(rows: unknown[]): void }).receive([{ name: 'projects/x', fields: {} }, { name: `${documents}/users/me/settings/dialog_a`, updateTime: { seconds: until, nanos: 0 },
    fields: { kind: { stringValue: 'dialogPreference' }, chatId: { stringValue: 'a' }, isMuted: { booleanValue: true }, muteUntil: { integerValue: until } } }])
  receive(String(start + hour)); receive(String(start + 8 * hour)); receive('2147483647')
  assert.deepEqual(applied, [['a', { muted: true, until: start + hour }], ['a', { muted: true, until: start + 8 * hour }], ['a', { muted: true }]])
})

function sending() {
  const line = { ready: true, fails: false }, wrote: { chatId: string; changed: string[]; muteUntil?: number; silent?: boolean }[] = [], said: string[] = [], now = { value: start * 1000 }, held: (() => void)[] = []
  const queue = new sends.DialogPreferenceSends(() => line.ready, async (chatId, write) => { const { operationId: _id, ...rest } = write; wrote.push({ chatId, ...rest, changed: [...rest.changed] }); if (line.fails) throw new Error('lost') },
    { wrote: () => { said.push('wrote') }, unsent: () => { said.push('unsent') }, writeFailed: () => { said.push('failed') } }, () => now.value)
  return { line, wrote, said, now, held, queue, settle: () => new Promise(resolve => setImmediate(resolve)) }
}
test('#668 what did not reach the account goes when the line is back, once, with what was chosen since', async () => {
  const { line, wrote, said, queue, settle } = sending(); line.fails = true
  queue.send('a', ['muted'], { muteUntil: start + hour }); await settle(); assert.deepEqual(said, ['wrote', 'unsent'], 'the older document does not take the choice back meanwhile')
  queue.send('a', ['archived']); await settle(); line.fails = false; queue.retryNow(); await settle(); queue.retryNow(); await settle()
  assert.deepEqual(wrote.slice(1), [{ chatId: 'a', changed: ['muted', 'archived'], muteUntil: start + hour }, { chatId: 'a', changed: ['muted', 'archived'], muteUntil: start + hour }])
})
test('#668 with no line at all it waits without a try; ended meanwhile, nothing is told; refused, it rests after a few and is not given up (#1147)', async () => {
  const { line, wrote, said, now, queue, settle } = sending(); line.ready = false
  queue.send('a', ['muted'], { muteUntil: start + hour }); for (let i = 0; i < 9; i++) { queue.retryNow(); await settle() }; assert.equal(wrote.length, 0)
  now.value += 2 * hour * 1000; line.ready = true; queue.retryNow(); await settle(); assert.equal(wrote.length, 0); assert.equal(said.at(-1), 'failed', 'the document is followed again')
  line.fails = true; queue.send('b', ['muted']); await settle(); for (let i = 0; i < 9; i++) { queue.again(); await settle() }
  assert.equal(wrote.length, sends.preferenceTries); assert.equal(said.at(-1), 'unsent')
  now.value += sends.preferenceRestMs; queue.again(); await settle(); assert.equal(wrote.length, sends.preferenceTries + 1); queue.again(); await settle(); assert.equal(wrote.length, sends.preferenceTries + 1)
  line.fails = false; queue.retryNow(); await settle(); assert.equal(wrote.length, sends.preferenceTries + 2, 'the line is back'); queue.retryNow(); await settle(); assert.equal(wrote.length, sends.preferenceTries + 2)
})

test('#668 the session keeps the end, sends through the queue and closes both', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /await this\.chatFlags\.set\(chatId, \{ \.\.\.flags, \.\.\.\(muteFor !== undefined && muteUntil !== undefined \? \{ mutedUntil: muteUntil \} : \{\}\) \}\)/)
  assert.match(session, /this\.stopReachability = reachability\.subscribe\([\s\S]{0,900}?this\.dialogPreferenceSends\.retryNow\(\)/)
  assert.match(session, /this\.closed = true; this\.chatFlags\.close\(\); this\.dialogPreferenceSends\.close\(\)/)
  assert.match(readFileSync('src/main/storage/delivery-worker.ts', 'utf8'), /ALTER TABLE chat_flags ADD COLUMN muted_until INTEGER NOT NULL DEFAULT 0/)
})

test('#668 an archive or a sound that makes the account\'s first document of a chat carries the mute\'s end', () => {
  const made = (flags: { muted: boolean; archived: boolean; mutedUntil?: number }, changed: 'archived' | 'sound') => (dialogPreferenceWrites('n', 'a', { ...preferenceState(flags), operationId: 'o', changed: [changed] }).create as { update: { fields: Record<string, unknown> } }).update.fields
  assert.deepEqual(made({ muted: true, archived: true, mutedUntil: start + hour }, 'archived').muteUntil, { integerValue: String(start + hour) })
  assert.deepEqual(made({ muted: true, archived: false, mutedUntil: 0 }, 'sound').muteUntil, { integerValue: '2147483647' }); assert.equal(made({ muted: false, archived: true, mutedUntil: 0 }, 'archived').muteUntil, undefined)
  assert.match(readFileSync('src/main/accounts/session.ts', 'utf8'), /writeDialogPreference\(this\.profile\.uid, \{ chatId, \.\.\.preferenceState\(flags\), \.\.\.write \}/)
})
