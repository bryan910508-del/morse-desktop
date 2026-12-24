import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import * as outbox from '../../src/main/messaging/outbox'
import { InquirySends } from '../../src/main/accounts/inquiry-sends'
import { executeInquirySend, type InquirySendCommand } from '../../src/main/storage/inquiry-send-table'
import type { StoredIntent } from '../../src/main/storage/delivery-protocol'

// #465 (the user, Russia 12-21: the photo server cannot be reached, texts can). «Texts first» on a line like that: what is
// written goes past a photo, a video or a forward that waits — one rule in the three apps (iOS 693acf725).
const { nextIntent, sendableBesideUpload } = outbox
const item = (sequence: number, kind: 'text' | 'file', state: StoredIntent['state'], reason = '', forward?: string, chatId = 'a'): StoredIntent =>
  ({ id: `m${sequence}`, sequence, chatId, text: '', createdAt: sequence, state, reason, wire: { type: kind === 'file' ? 'image' : 'text' }, ...(kind === 'file' ? { parts: [{ index: 0 }] } : {}), ...(forward ? { forwardOperationId: forward } : {}) } as unknown as StoredIntent)
const pick = (rows: StoredIntent[], uploading: string | string[] | null, stalled: string[] = [], due: Record<string, number> = {}): string | null =>
  nextIntent(rows, 1000, id => due[id] ?? 0, row => sendableBesideUpload(row, new Set(uploading === null ? [] : [uploading].flat())), id => stalled.includes(id)).intent?.id ?? null

test('(1) a text written after a forwarded [photo, text] goes past both while the photo goes up, waits or has failed', () => {
  const rest = [item(2, 'text', 'queued', '', 'f'), item(3, 'text', 'queued')]
  assert.equal(pick([item(1, 'file', 'uploading', '', 'f'), ...rest], 'm1'), 'm3')
  assert.equal(pick([item(1, 'file', 'upload-failed', 'upload-network', 'f'), ...rest], null, [], { m1: 5000 }), 'm3')
  // Two forwards: the second's text is a text too.
  assert.equal(pick([item(1, 'file', 'uploading', '', 'f'), item(2, 'text', 'queued', '', 'f'), item(4, 'text', 'queued', '', 'g')], 'm1'), 'm4')
})
test('(2) the forward keeps its own order: its text waits for its photo — until the photo has failed or had no line for a minute', () => {
  const photo = (state: StoredIntent['state'], reason = ''): StoredIntent[] => [item(1, 'file', state, reason, 'f'), item(2, 'text', 'queued', '', 'f')]
  assert.equal(pick(photo('uploading'), 'm1'), null, 'the photo is going up')
  assert.equal(pick(photo('upload-failed', 'upload-network'), null, [], { m1: 5000 }), null, 'cut off a moment ago')
  assert.equal(pick(photo('upload-failed', 'upload-network'), null, ['m1'], { m1: 5000 }), 'm2', 'no line for a minute')
  assert.equal(pick(photo('upload-failed', 'upload-permission'), null), 'm2', 'the photo has failed')
  assert.equal(pick([item(1, 'file', 'failed', 'CONFLICT', 'f'), item(2, 'text', 'queued', '', 'f')], null), 'm2')
  // On a good line: the photo is up and is sent first, then its text.
  assert.equal(pick(photo('queued'), null), 'm1'); assert.equal(pick(photo('uncertain', 'ack-pending'), null, [], { m1: 5000 }), null)
})
test('(3) photos and videos keep their order among themselves, a stalled one included', () => {
  const rows = [item(1, 'file', 'upload-failed', 'upload-network', 'f'), item(2, 'file', 'uploading', '', 'f'), item(3, 'file', 'uploading')]
  // #489: the later ones go up meanwhile (up to three at once), but once up they are sent in their order.
  assert.equal(pick(rows, null, ['m1'], { m1: 5000 }), 'm3', 'a written one before a forward\'s copy (plan-send-priority 3)')
  assert.equal(pick(rows, 'm3', ['m1'], { m1: 5000 }), 'm2')
  assert.equal(pick(rows, 'm3'), 'm1', 'once due, the cut-off one resumes beside them')
  const up = [item(1, 'file', 'upload-failed', 'upload-network', 'f'), item(2, 'file', 'queued', '', 'f'), item(3, 'file', 'queued')]
  assert.equal(pick(up, null, ['m1'], { m1: 5000 }), null)
})
test('a text goes past a forward waiting for its turn (FLOOD_WAIT), not past one that may go now', () => {
  const rows = [item(1, 'text', 'queued', '', 'f'), item(2, 'text', 'queued', '', 'f'), item(3, 'text', 'queued')]
  assert.equal(pick(rows, null), 'm1')
  assert.equal(pick(rows, null, [], { m1: 5000, m2: 5000 }), 'm3')
  // Its own message still waiting for an answer holds it, as ever.
  assert.equal(pick([item(1, 'text', 'uncertain', 'ack-pending'), item(2, 'text', 'queued')], null, [], { m1: 5000 }), null)
})
test('a minute without a line: every photo not up yet counts it from when it came to wait, anew from each byte of any of them; once passed it stays passed', () => {
  const { UploadStalls } = outbox
  const stalls = new UploadStalls()
  assert.equal(stalls.stalled('a', 0), false); assert.equal(stalls.at('a'), null)
  stalls.waiting(new Set(['a']), 1000); stalls.waiting(new Set(['a', 'b']), 30000)
  assert.equal(stalls.at('a'), 61000); assert.equal(stalls.stalled('a', 60999), false)
  stalls.moved('a', 5, 60000); assert.equal(stalls.stalled('a', 61000), false)
  stalls.moved('a', 5, 90000) // a new try finds what the server has: nothing new went
  assert.equal(stalls.at('a'), 120000); assert.equal(stalls.at('b'), 120000, 'the one behind it waits its turn while bytes go')
  // The photo before it has no line, so this one has none either, though it was never tried.
  assert.equal(stalls.stalled('a', 120000), true); assert.equal(stalls.stalled('b', 120000), true)
  stalls.moved('a', 9, 120001); assert.equal(stalls.stalled('a', 120002), true); assert.equal(stalls.at('a'), null)
  stalls.waiting(new Set(), 130000); assert.equal(stalls.stalled('a', 999999), false)
  // The clock set back (#442 D4): the minute is counted from now, not from a time that has not come.
  stalls.waiting(new Set(['c']), 900000); stalls.waiting(new Set(['c']), 5000); assert.equal(stalls.at('c'), 65000)
  // The queue counts every photo on its way, and looks again when the minute is over, not only when something else wakes it.
  const source = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  assert.match(source, /this\.stalls\.waiting\(new Set\(rows\.filter\(goingUp\)/); assert.match(source, /this\.stalls\.at\(/)
})
test('a forward behind a photo that has no line: its text goes too after the minute', () => {
  const rows = [item(1, 'file', 'uploading'), item(2, 'file', 'uploading', '', 'f'), item(3, 'text', 'queued', '', 'f')]
  assert.equal(pick(rows, 'm1'), 'm2', '#489: the forward\'s photo goes up beside the first')
  assert.equal(pick(rows, ['m1', 'm2']), null); assert.equal(pick(rows, ['m1', 'm2'], ['m1', 'm2']), 'm3')
})

// The inquiry rooms' queue.
const uid = 'sub1', rooms = ['ch1_sub1', 'ch2_sub1'] as const
const opened: InquirySends[] = []
after(async () => { for (const sends of opened) await sends.close() })
function database(): Database.Database {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE inquiry_sends (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, inquiry_id TEXT NOT NULL, digest TEXT NOT NULL,
    payload TEXT NOT NULL, media BLOB, media_url TEXT, state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);`)
  return db
}
function queue(db: Database.Database, upload: (id: string, signal: AbortSignal) => Promise<string>) {
  const sent: string[] = [], uploads: string[] = []
  const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 60000 }) }
  const sends = new InquirySends(uid, auth, () => {}, async <T>(command: InquirySendCommand) => executeInquirySend(db, command) as T, () => {}, {
    send: async payload => { sent.push(String(payload.clientMessageId)); return { ok: true } },
    upload: async (request, signal) => { uploads.push(request.messageId); return upload(request.messageId, signal) }
  })
  opened.push(sends)
  return { sends, sent, uploads }
}
const text = (id: string, inquiryId: string) => ({ id, inquiryId, message: { senderType: 'subscriber', type: 'text', text: 'hi' }, preview: { kind: 'text' as const, text: 'hi' } })
const photo = (id: string, inquiryId: string) => ({ id, inquiryId, message: { senderType: 'subscriber', type: 'image', text: '' }, preview: { kind: 'image' as const, text: '' },
  media: { bytes: new Uint8Array([1, 2, 3]), extension: 'jpg' as const, noun: 'photo', urlInText: true } })
const id = (): string => randomUUID().toUpperCase(), wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const never = (_id: string, signal: AbortSignal): Promise<string> => new Promise((_done, fail) => signal.addEventListener('abort', () => fail(new Error('stopped')), { once: true }))

test('(4) inquiry rooms: a text goes past its room\'s photo, and another room\'s text and photo are not stopped by it', async () => {
  const stuck = id(), later = id(), other = id(), otherPhoto = id()
  const q = queue(database(), (messageId, signal) => messageId === stuck ? never(messageId, signal) : Promise.resolve('https://storage/x'))
  await q.sends.load(); await q.sends.enqueue(photo(stuck, rooms[0])); await wait(20)
  await q.sends.enqueue(text(later, rooms[0])); await q.sends.enqueue(text(other, rooms[1])); await q.sends.enqueue(photo(otherPhoto, rooms[1])); await wait(60)
  assert.deepEqual(q.sent.sort(), [later, other, otherPhoto].sort())
  assert.deepEqual(q.sends.items().filter(entry => entry.state !== 'sent').map(entry => [entry.id, entry.state]), [[stuck, 'sending']])
})
test('(4) an inquiry photo is cancelled while it goes up: the upload stops, nothing is sent, the next photo goes', async () => {
  const stuck = id(), next = id(); let stopped = false
  const q = queue(database(), async (messageId, signal) => { if (messageId !== stuck) return 'https://storage/x'; signal.addEventListener('abort', () => { stopped = true }); return never(messageId, signal) })
  await q.sends.load(); await q.sends.enqueue(photo(stuck, rooms[0])); await q.sends.enqueue(photo(next, rooms[0])); await wait(20)
  assert.deepEqual(q.uploads, [stuck], 'one at a time in a room')
  await q.sends.discard(stuck); await wait(60)
  assert.equal(stopped, true); assert.deepEqual(q.sent, [next]); assert.equal(q.sends.items().some(entry => entry.id === stuck), false)
  // The window offers it, with the words the chats have.
  assert.match(readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8'), /tr\('보내기 취소'\)/)
})
test('(5) the same after the app starts again, and each message once; on a good line [photo, text] arrive in order', async () => {
  const db = database(), stuck = id(), later = id()
  const first = queue(db, never)
  await first.sends.load(); await first.sends.enqueue(photo(stuck, rooms[0])); await wait(10); await first.sends.close()
  const second = queue(db, never)
  await second.sends.load(); await second.sends.enqueue(text(later, rooms[0])); await wait(60)
  assert.deepEqual(second.sent, [later]); await second.sends.close()
  const third = queue(db, async () => 'https://storage/x')
  await third.sends.load(); await wait(60)
  assert.deepEqual(third.sent, [stuck], 'the text is not sent again')
  const good = queue(database(), async () => { await wait(1); return 'https://storage/x' }), one = id(), two = id()
  await good.sends.load(); await good.sends.enqueue(photo(one, rooms[0])); await wait(40); await good.sends.enqueue(text(two, rooms[0])); await wait(40)
  assert.deepEqual(good.sent, [one, two])
})
