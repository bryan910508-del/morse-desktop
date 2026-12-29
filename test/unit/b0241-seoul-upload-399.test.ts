import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { after, test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { AccountSession } from '../../src/main/accounts/session'
import { InquirySends } from '../../src/main/accounts/inquiry-sends'
import { OutboxPump } from '../../src/main/messaging/outbox'
import { executeInquirySend, type InquirySendCommand } from '../../src/main/storage/inquiry-send-table'
import { executeUpload, listUploadParts, validateUploadReference } from '../../src/main/storage/upload-table'
import { uploadAttachment } from '../../src/main/network/media-upload-api'
import { uploadInquiryAttachment } from '../../src/main/network/inquiry-photo-upload-api'

// #399 (contracts/399-two-buckets.md §6): a chat's and an inquiry's new files go to the bucket in Seoul while seoul_media_upload is on. Which bucket is
// decided once, before a byte goes up, and kept with the send: going on, trying again and an album's other files end where they began.
const us = 'talky-a38c3.firebasestorage.app', kr = 'morse-media-kr', me = 'me', chat = 'chat1'
const realFetch = globalThis.fetch, opened: InquirySends[] = []
after(async () => { globalThis.fetch = realFetch; for (const sends of opened) await sends.close() })
const digest = (kind: string, bytes: Uint8Array, form: 'hex' | 'base64'): string => createHash(kind).update(bytes).digest(form)
const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }) } as never
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

// The file server: each bucket holds its own files. `cut` loses that bytes request on the way.
function storage(cut = 0) {
  const files = new Map<string, { head: Record<string, unknown>; bytes: Buffer; final: boolean }>(), asked: string[] = []; let parts = 0
  globalThis.fetch = (async (url: string, init: { method: string; headers: Record<string, string>; body?: string | Uint8Array }) => {
    const at = new URL(url)
    if (at.hostname !== 'firebasestorage.googleapis.com') return new Response(JSON.stringify({ result: { ok: true, chatId: chat } }), { status: 200 })
    const [, , , bucket, , path] = at.pathname.split('/'), name = at.searchParams.get('name') ?? decodeURIComponent(path ?? ''), key = `${bucket}/${name}`, command = init.headers['X-Goog-Upload-Command']
    asked.push(bucket!)
    const body = (): string => { const file = files.get(key)!; return JSON.stringify({ ...file.head, bucket, name, size: String(file.bytes.length), md5Hash: digest('md5', file.bytes, 'base64'), generation: '1', downloadTokens: 'tok' }) }
    const file = files.get(key)
    if (init.method === 'GET') return file?.final ? new Response(body(), { status: 200 }) : new Response('', { status: 404 })
    if (command === 'start') { files.set(key, { head: JSON.parse(init.body as string) as Record<string, unknown>, bytes: Buffer.alloc(0), final: false }); return new Response('', { status: 200, headers: { 'X-Goog-Upload-Status': 'active', 'X-Goog-Upload-URL': `https://firebasestorage.googleapis.com/v0/b/${bucket}/o?name=${encodeURIComponent(name)}&upload_id=u1` } }) }
    if (command === 'query') return new Response('', { status: 200, headers: { 'X-Goog-Upload-Status': 'active', 'X-Goog-Upload-Size-Received': String(file!.bytes.length) } })
    if (++parts === cut) throw new TypeError('fetch failed')
    file!.bytes = Buffer.concat([file!.bytes, Buffer.from(init.body as Uint8Array)]); file!.final = command!.includes('finalize')
    return new Response(file!.final ? body() : '', { status: 200, headers: { 'X-Goog-Upload-Status': file!.final ? 'final' : 'active' } })
  }) as typeof fetch
  return { files, asked, buckets: () => [...new Set(asked)] }
}

function store(): Database.Database {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE reply_drafts (chat_id TEXT PRIMARY KEY, selection_id TEXT NOT NULL, message_id TEXT NOT NULL);
    CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT, queued TEXT);
    CREATE TABLE upload_parts (intent_id TEXT NOT NULL, part_index INTEGER NOT NULL, descriptor TEXT NOT NULL, source BLOB NOT NULL, url TEXT, PRIMARY KEY(intent_id,part_index));
    CREATE TABLE inquiry_sends (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, inquiry_id TEXT NOT NULL, digest TEXT NOT NULL,
      payload TEXT NOT NULL, media BLOB, media_url TEXT, state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);`)
  return db
}
type Command = Parameters<typeof executeUpload>[2]
const picture = (at: number): Buffer => Buffer.from(`picture ${at}`)
function album(id: string, count: number, extra: Record<string, unknown> = {}): Command {
  const parts = Array.from({ length: count }, (_, at) => { const bytes = picture(at); return { bytes, upload: { id, chatId: chat, name: 'p.jpg', kind: 'image', size: bytes.length, contentType: 'image/jpeg',
    path: `chat_media/${chat}/${id}${count > 1 ? `_${at}` : ''}.jpg`, sha256: digest('sha256', bytes, 'hex'), md5: digest('md5', bytes, 'base64'), session: null, ...extra } } })
  return { kind: 'enqueue-attachment', request: { id, chatId: chat, senderId: me, caption: '', itemIds: parts.map((_, at) => `${id}-${at}`), reply: null },
    wire: { id, chatId: chat, senderId: me, type: 'image', text: '', mediaUrl: '', isSilent: false, isEncrypted: false, protocolVersion: 3 }, parts } as unknown as Command
}
// What the queue does before the first file goes, over a real store.
const place = async (db: Database.Database, id: string, on: () => boolean): Promise<void> => {
  const intent = { id, parts: listUploadParts(db, id) }
  await (OutboxPump.prototype as unknown as { placeUpload(this: unknown, intent: unknown): Promise<void> }).placeUpload.call({ seoulUpload: async () => on(), store: async (command: Command) => executeUpload(db, me, command) }, intent)
  assert.deepEqual(intent.parts, listUploadParts(db, id), 'what goes on is what is written')
}
const send = async (db: Database.Database, id: string, index: number): Promise<string> => {
  const part = listUploadParts(db, id)[index]!
  const url = await uploadAttachment(auth, me, part.upload, picture(index), async session => { executeUpload(db, me, { kind: 'upload-session', id, index, session }) }, () => {}, new AbortController().signal, Boolean(part.url))
  executeUpload(db, me, { kind: 'upload-complete', id, index, url })
  return url
}

test('#399 off: a file goes where it went, and its record says nothing new', async () => {
  const server = storage(), db = store(); executeUpload(db, me, album('A1', 1)); const before = db.prepare('SELECT descriptor FROM upload_parts').get()
  await place(db, 'A1', () => false)
  assert.deepEqual(db.prepare('SELECT descriptor FROM upload_parts').get(), before)
  assert.match(await send(db, 'A1', 0), new RegExp(`/v0/b/${us}/o/chat_media%2F`)); assert.deepEqual(server.buckets(), [us])
})
test('#399 on: an album goes to Seoul whole, cut and tried again, though the switch goes off midway', async () => {
  const server = storage(1), db = store(); let on = true; executeUpload(db, me, album('A2', 2))
  await place(db, 'A2', () => on)
  await assert.rejects(send(db, 'A2', 0)); on = false
  await place(db, 'A2', () => on)
  const urls = [await send(db, 'A2', 0), await send(db, 'A2', 1)]
  assert.deepEqual(server.buckets(), [kr]); for (const url of urls) assert.match(url, new RegExp(`^https://firebasestorage\\.googleapis\\.com/v0/b/${kr}/o/chat_media%2F.*alt=media&token=tok$`))
  assert.equal(executeUpload(db, me, { kind: 'upload-ready', id: 'A2' }), null)
  const wire = JSON.parse((db.prepare('SELECT wire FROM intents').get() as { wire: string }).wire) as { mediaUrl: string; mediaKeys: string[] }
  assert.equal(wire.mediaUrl, urls[0]); assert.deepEqual(wire.mediaKeys, urls)
})
test('#399 a send that began in the first bucket ends there, though the switch comes on', async () => {
  const server = storage(1), db = store(); let on = false; executeUpload(db, me, album('A3', 2))
  await place(db, 'A3', () => on); await assert.rejects(send(db, 'A3', 0)); on = true
  await place(db, 'A3', () => on); await send(db, 'A3', 0); await place(db, 'A3', () => on); await send(db, 'A3', 1)
  assert.deepEqual(server.buckets(), [us]); assert.equal(executeUpload(db, me, { kind: 'upload-place', id: 'A3' }), false, 'nor by asking the store')
})
test('#399 an address or a place in the other bucket is refused, and so is a bucket of any other name', async () => {
  storage(); const db = store(); executeUpload(db, me, album('A4', 1)); await place(db, 'A4', () => true)
  const upload = listUploadParts(db, 'A4')[0]!.upload, session = (bucket: string) => `https://firebasestorage.googleapis.com/v0/b/${bucket}/o?upload_id=u1`
  assert.throws(() => executeUpload(db, me, { kind: 'upload-session', id: 'A4', index: 0, session: session(us) })); executeUpload(db, me, { kind: 'upload-session', id: 'A4', index: 0, session: session(kr) })
  assert.throws(() => validateUploadReference(`gs://${us}/${upload.path}`, upload)); validateUploadReference(`gs://${kr}/${upload.path}`, upload)
  assert.throws(() => validateUploadReference(`gs://${kr}/${upload.path}`, { ...upload, bucket: undefined })); assert.throws(() => validateUploadReference(`gs://other/${upload.path}`, { ...upload, bucket: 'other' }))
  assert.throws(() => executeUpload(store(), me, album('A5', 1, { bucket: kr })), 'nothing comes into the queue with one')
  assert.equal(await uploadAttachment(auth, me, { ...upload, session: null }, picture(0), async () => {}, () => {}, new AbortController().signal, false, 'gs'), `gs://${kr}/${upload.path}`)
})

const photo = (id: string) => ({ id, inquiryId: 'ch1_me', message: { senderType: 'subscriber', type: 'image', text: '' }, preview: { kind: 'image' as const, text: '' }, media: { bytes: new Uint8Array(Buffer.alloc(400 * 1024, 7)), extension: 'jpg' as const, noun: '사진', urlInText: true } })
function inquiries(db: Database.Database, on: () => boolean) {
  const sent: Record<string, unknown>[] = [], sends = new InquirySends(me, auth, () => {}, async <T>(command: InquirySendCommand) => executeInquirySend(db, command) as T, () => {}, {
    send: async payload => { sent.push(payload); return { ok: true } }, upload: (file, signal, validate, at) => uploadInquiryAttachment(auth, me, file, signal, () => {}, validate, at) })
  sends.seoulUpload = async () => on(); opened.push(sends)
  return { sends, sent }
}
for (const first of [true, false]) test(`#399 an inquiry's file begun with the switch ${first ? 'on' : 'off'} ends in that bucket after the app starts again with it ${first ? 'off' : 'on'}`, async () => {
  const server = storage(2), db = store(), id = first ? '0F4C1F7E-3C2B-4E6A-9C1D-2B7A4F8E9D10' : '0F4C1F7E-3C2B-4E6A-9C1D-2B7A4F8E9D11', bucket = first ? kr : us
  const before = inquiries(db, () => first); await before.sends.load(); await before.sends.enqueue(photo(id)); await wait(60); assert.equal(before.sent.length, 0, 'cut'); await before.sends.close()
  const again = inquiries(db, () => !first); await again.sends.load(); for (let i = 0; i < 100 && !again.sent.length; i++) await wait(20)
  assert.deepEqual(server.buckets(), [bucket]); assert.ok(String(again.sent[0]!.mediaUrl).startsWith(`https://firebasestorage.googleapis.com/v0/b/${bucket}/o/inquiry_files%2F`)); assert.equal(again.sent[0]!.bucket, undefined)
})

test('#399 the switch: last off, a file does not wait for it; last on, it is waited for, and no answer is off', async () => {
  const ask = (remembered: boolean, read: () => Promise<boolean | null>, written: boolean[] = []): Promise<boolean> => (AccountSession.prototype as unknown as { seoulUploadOn(this: unknown): Promise<boolean> }).seoulUploadOn.call({
    closed: false, switchMemory: () => ({ read: async () => remembered, write: (on: boolean) => { written.push(on) } }), seoulUploadRead: read })
  const written: boolean[] = [], began = Date.now()
  assert.equal(await ask(false, () => new Promise(() => {})), false); assert.ok(Date.now() - began < 500)
  assert.equal(await ask(false, async () => true, written), false); await wait(5); assert.deepEqual(written, [true], 'the next one goes there')
  assert.equal(await ask(true, async () => true), true); assert.equal(await ask(true, async () => false), false)
  assert.equal(await ask(true, async () => null), false); assert.equal(await ask(true, async () => { throw new Error('refused') }), false)
  assert.equal(await ask(true, () => new Promise(() => {})), false, 'and none in a second and a half')
})
