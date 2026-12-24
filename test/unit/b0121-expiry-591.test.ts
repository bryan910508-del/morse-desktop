import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ExpiredMessages } from '../../src/main/accounts/expired-messages'
import { ServerClock } from '../../src/main/network/server-clock'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// #591 (the review 12-23, after #581): nothing expired is taken away while the server's time is not known — at a start, or
// after a sleep, whose length the timers stood still for too. The moment it is known the open room looks again (tdesktop
// checkTTLs, data_session.cpp:3220-3240, runs again from base::unixtime's update signal).
const start = 1_800_000_000_000
const token = (local: number) => Math.floor(local / 1000)
const doc = (id: string, ms: number): FirestoreDocument => ({ name: `${documents}/chats/c1/messages/${id}`, updateTime: { seconds: '5', nanos: 0 },
  fields: { senderId: { stringValue: 'peer1' }, type: { stringValue: 'text' }, deleteAt: { timestampValue: { seconds: String(Math.floor(ms / 1000)), nanos: 0 } } } } as unknown as FirestoreDocument)
const settle = () => new Promise(resolve => setImmediate(resolve))

test('#591 the clock says when its time becomes the server\'s — at the first answer, and again after a sleep, not at each answer', () => {
  let local = start, steady = 0, told = 0
  const clock = new ServerClock(() => local, () => steady), stop = clock.onSure(() => { told++; assert.equal(clock.sure, true) })
  clock.issued(token(local), local); assert.equal(told, 1)
  local += 60_000; steady += 60_000; clock.issued(token(local), local); assert.equal(told, 1, 'known all along')
  local += 7_200_000; assert.equal(clock.sure, false, 'asleep for two hours: the steady clock stood still')
  clock.answered(local - 100, local, local - 50); assert.equal(told, 2)
  stop(); local += 7_200_000; clock.issued(token(local), local); assert.equal(told, 2)
})

test('#591 a room open since before the server\'s time was known takes what has expired once it is', async () => {
  let local = start; const steady = 0, removed: string[] = [], clock = new ServerClock(() => local, () => steady), docs = [doc('m1', start - 5000), doc('m2', start + 7_000_000)]
  const expired: ExpiredMessages = new ExpiredMessages(async entry => { removed.push(entry.id) }, () => true, () => clock.sure ? clock.now() : null, () => expired.sweep(docs), clock)
  expired.sweep(docs); await settle(); assert.deepEqual(removed, [], 'not known: nothing')
  clock.issued(token(local), local); await settle(); assert.deepEqual(removed, ['m1'])
  local += 7_200_000; clock.issued(token(local), local); await settle(); assert.deepEqual(removed, ['m1', 'm2'], 'its moment came while the computer slept')
  expired.close(); local += 7_200_000; docs.push(doc('m3', start)); clock.issued(token(local), local); await settle(); assert.deepEqual(removed, ['m1', 'm2'], 'a closed room')
})

test('#591 both kinds of room look again, their next moment timed anew', () => {
  const history = readFileSync('src/main/accounts/history-reader.ts', 'utf8'), inquiries = readFileSync('src/main/accounts/channel-inquiries.ts', 'utf8')
  assert.match(history, /undefined, \(\) => \{ if \(!this\.closed && !this\.failed\) this\.publish\(\) \}\)/)
  assert.match(history, /this\.abort\.abort\(\); this\.expired\.close\(\);/)
  assert.match(inquiries, /undefined, \(\) => \{ if \(this\.thread === state\) \{ this\.expireMessages\(state\); this\.changed\(\) \} \}\)/)
})
