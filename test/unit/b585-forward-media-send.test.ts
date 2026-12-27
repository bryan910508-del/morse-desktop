import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { featureOn, featureSwitches } from '../../src/main/api/feature-switch'
import { ForwardMediaShare, shareLimitMs, sharedTargets } from '../../src/main/accounts/forward-media-share'
import { prepareForwardMedia } from '../../src/main/media/forward-media'
import { forwardMediaDigest, insertForwardMedia } from '../../src/main/storage/forward-media-table'
import { storageBucket, type MediaResource } from '../../src/main/media/media-document'
import { textDigest } from '../../src/main/messaging/text-identity'
import type { PreparedForwardMedia } from '../../src/main/storage/forward-media-protocol'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import type { ChatMessage, MediaSendWire } from '../../src/shared/model'

// B585 (A), sending (iOS server report 2026-11-18-b585-server.md §1 · §7-2, contract «검토 정함 2–4»): with
// forward_media_share on, a forward first asks shareMorseForwardMedia once per target room for the batch; a message the
// server shared goes with the original's objects as gs:// addresses (no token, no upload); a refusal, a failed or slow
// call (10 s, review 17:0x ④) or the switch off sends the bytes again, as now. Inquiry, secret and sticker media never.
const gs = (path: string) => `gs://${storageBucket}/${path}`
const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'ac' }) } as unknown as ReadCredentials

test('the switch is forward_media_share: app_config for everyone, featureAccess.forwardMediaShare for an account, off without either', () => {
  assert.equal(featureSwitches.forward_media_share, 'forwardMediaShare')
  const doc = (fields: Record<string, boolean>) => ({ name: 'x', fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { booleanValue: v }])) }) as never
  assert.equal(featureOn('forward_media_share', null, null), false)
  assert.equal(featureOn('forward_media_share', doc({ enabled: true }), null), true)
  assert.equal(featureOn('forward_media_share', null, doc({ forwardMediaShare: true })), true)
})

test('share: once per target room for the batch, 100 at most a call, its answer read; off asks nothing', async () => {
  const calls: { name: string; data: Record<string, unknown>; timeout?: number }[] = []
  const ids = Array.from({ length: 130 }, (_, n) => `m${n}`)
  const share = new ForwardMediaShare(auth, async () => true, async (_a, name, data, _s, options) => {
    calls.push({ name, data, timeout: options?.timeout })
    const asked = data.sourceMessageIds as string[]
    return { ok: true, shared: asked.filter(id => id !== 'm1').map(id => ({ messageId: id, resourceURLs: [gs(`chat_media/src/${id}.jpg`), 'https://firebasestorage.googleapis.com/v0/b/x/o/y?token=t', `gs://other/chat_media/src/${id}.jpg`] })),
      refused: [{ messageId: 'm1', reason: 'hidden' }] }
  })
  const objects = await share.plan('src', ['t1', 't2']).objects(ids, auth.signal)
  assert.deepEqual(calls.map(call => [call.name, call.data.targetChatId, (call.data.sourceMessageIds as string[]).length, call.data.sourceChatId]).sort(),
    [['shareMorseForwardMedia', 't1', 100, 'src'], ['shareMorseForwardMedia', 't1', 30, 'src'], ['shareMorseForwardMedia', 't2', 100, 'src'], ['shareMorseForwardMedia', 't2', 30, 'src']].sort() as never,
    'sorted for the check: per target, chunks of 100')
  assert.ok(calls.every(call => call.timeout === shareLimitMs) && shareLimitMs === 10_000)
  // #151: an answer without pairs (an older server) keeps the shared originals as the message's urls.
  assert.deepEqual(objects.get('t1')?.get('m0'), { urls: [gs('chat_media/src/m0.jpg')] }, 'only this bucket\'s gs:// addresses — never a token address')
  assert.equal(objects.get('t1')?.has('m1'), false, 'refused')
  let asked = 0
  const off = await new ForwardMediaShare(auth, async () => false, async () => { asked++; return {} }).plan('src', ['t1']).objects(['m0'], auth.signal)
  assert.equal(asked, 0); assert.equal(off.size, 0)
})

test('share: a failed call, or one slower than its limit, leaves that target to the upload', async t => {
  // Review 12-14 04:5x ② (prevention, no failure on record): the 30 ms limit is reached by timers moved here, not by
  // this Mac's clock.
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const share = new ForwardMediaShare(auth, async () => true, async (_a, _n, data) => {
    if (data.targetChatId === 't1') throw new Error('PERMISSION_DENIED')
    if (data.targetChatId === 't2') return new Promise(() => {})
    return { ok: true, shared: [{ messageId: 'm0', resourceURLs: [gs('chat_media/src/m0.jpg')] }], refused: [] }
  }, 30)
  let settled = false
  const pending = share.plan('src', ['t1', 't2', 't3']).objects(['m0'], auth.signal).finally(() => { settled = true })
  const flush = async () => { for (let turn = 0; turn < 50 && !settled; turn++) await new Promise(resolve => setImmediate(resolve)) }
  await flush()
  assert.equal(settled, false, 'the slow target is still within its limit')
  t.mock.timers.tick(30); await flush()
  assert.ok(settled, 'settled at its limit, no later')
  const objects = await pending
  assert.deepEqual([objects.get('t1')?.size ?? 0, objects.get('t2')?.size ?? 0, objects.get('t3')?.size], [0, 0, 1])
})

test('a message goes shared to a target only when every one of its objects was shared there', () => {
  const resources = [{ path: 'chat_media/src/a.jpg' }, { path: 'chat_media/src/b.jpg' }]
  const objects = new Map([['t1', new Map([['m', [gs('chat_media/src/b.jpg'), gs('chat_media/src/a.jpg')]]])], ['t2', new Map([['m', [gs('chat_media/src/a.jpg')]]])]])
  assert.deepEqual(sharedTargets(resources, 'm', objects, ['t1', 't2', 't3']), ['t1'])
})

const message = (kind: ChatMessage['kind'], extra: Partial<ChatMessage> = {}) => ({ id: 'm', version: '1:0', kind, text: '', caption: '바다', serverConfirmed: true, readEligible: true, mediaMetadata: {},
  attachments: [{ index: 0, kind, name: '사진', available: true, blind: false }], ...extra }) as unknown as ChatMessage
const resource = (path: string, kind: MediaResource['summary']['kind'] = 'image', size?: number): MediaResource =>
  ({ path, summary: { index: 0, kind, name: kind === 'file' ? 'report.pdf' : '사진', available: true, blind: false, ...(size ? { size } : {}) } })
const noFetch = () => { const before = globalThis.fetch; globalThis.fetch = (async () => { throw new Error('nothing is downloaded') }) as typeof fetch; return () => { globalThis.fetch = before } }

test('shared to every target: no download, no bytes — the copies name the original\'s objects', async () => {
  const restore = noFetch()
  try {
    const plan = { targets: ['t1', 't2'], objects: async () => new Map([['t1', new Map([['m', [gs('chat_media/src/a.jpg')]]])], ['t2', new Map([['m', [gs('chat_media/src/a.jpg')]]])]]) }
    const media = await prepareForwardMedia(auth, () => ({ message: message('image'), resources: [resource('chat_media/src/a.jpg')] }), 2, auth.signal, () => {}, 0, undefined, plan)
    assert.deepEqual(media.parts, [])
    assert.deepEqual(media.shared, { urls: [gs('chat_media/src/a.jpg')], targets: ['t1', 't2'], name: '사진' })
  } finally { restore() }
})

test('a sticker, an inquiry object, or a forward with no share step asks nothing', async () => {
  let asked = 0
  const plan = { targets: ['t1'], objects: async () => { asked++; return new Map() } }
  const restore = noFetch()
  try {
    await prepareForwardMedia(auth, () => ({ message: message('sticker'), resources: [resource('chat_media/src/s.png', 'sticker')] }), 1, auth.signal, () => {}, 0, undefined, plan).catch(() => {})
    await prepareForwardMedia(auth, () => ({ message: message('image'), resources: [resource('inquiry_files/i/a.jpg')] }), 1, auth.signal, () => {}, 0, undefined, plan).catch(() => {})
  } finally { restore() }
  assert.equal(asked, 0)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.equal((session.match(/this\.forwardStickerReference, this\.forwardShare\(/g) ?? []).length, 3, 'the three chat → chat paths share: one, a batch, the field\'s forward')
  assert.match(session, /prepareForwardMedia\(this\.credentials, resolve, request\.targets\.length, signal, progress, 0, this\.forwardStickerReference, undefined, false, 1\), validate,/, 'an inquiry message into chats: as now (its bytes kept once, a forward job — #53 step 4-b)')
  assert.match(session, /prepareForwardMedia\(this\.credentials, resolve, request\.inquiryIds\.length, signal, progress\)/, 'into inquiry rooms: as now')
  assert.match(session, /prepareForwardBatch\(this\.credentials, \(\) => this\.inquiryForwardBatchSources\(request\), request\.targets\.length, signal, progress\)/, 'from an inquiry room: as now')
})

function db(): Database.Database {
  const value = new Database(':memory:')
  value.exec(`CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT);
    CREATE TABLE upload_parts (intent_id TEXT NOT NULL, part_index INTEGER NOT NULL, descriptor TEXT NOT NULL, source BLOB NOT NULL, url TEXT, PRIMARY KEY(intent_id,part_index));`)
  return value
}
const png = new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.alloc(64, 3)]))
const hashOf = (bytes: Uint8Array, kind: 'sha256' | 'md5') => createHash(kind).update(bytes).digest(kind === 'md5' ? 'base64' : 'hex')
const sharedPhoto = (targets: string[], withBytes: boolean): PreparedForwardMedia => ({ kind: 'image', metadata: { mediaWidthPx: 64, mediaHeightPx: 64 }, caption: '바다', isSilent: false, blind: false,
  parts: withBytes ? [{ name: 'photo.png', contentType: 'image/png', extension: 'png', sha256: hashOf(png, 'sha256'), md5: hashOf(png, 'md5'), bytes: png }] : [],
  shared: { urls: [gs('chat_media/src/a.jpg')], targets, name: '사진' } })
const source = { chatId: 'src', messageId: 'm', version: '1:0' }

test('a shared copy is queued as it is — the gs:// address, no upload — names hidden or not; the other targets upload', () => {
  const value = db()
  insertForwardMedia(value, 'me', { id: 'op', source, targets: [{ chatId: 't1', messageId: 'A' }, { chatId: 't2', messageId: 'B' }] } as never, sharedPhoto(['t1'], true))
  const rows = value.prepare('SELECT id,wire,digest,state,upload FROM intents ORDER BY sequence').all() as { id: string; wire: string; digest: string; state: string; upload: string | null }[]
  const shared = JSON.parse(rows[0]!.wire) as MediaSendWire
  assert.deepEqual([rows[0]!.state, rows[0]!.upload, shared.mediaUrl, shared.text, shared.imageCaption, shared.isForwarded], ['queued', null, gs('chat_media/src/a.jpg'), gs('chat_media/src/a.jpg'), '바다', true])
  assert.equal(rows[0]!.digest, textDigest(shared))
  assert.equal((value.prepare("SELECT COUNT(*) AS n FROM upload_parts WHERE intent_id='A'").get() as { n: number }).n, 0)
  assert.deepEqual([rows[1]!.state, JSON.parse(rows[1]!.wire).mediaUrl], ['uploading', ''], 't2 was refused: its copy uploads, as now')
  const hidden = db()
  insertForwardMedia(hidden, 'me', { id: 'op2', source, targets: [{ chatId: 't1', messageId: 'C' }], drop: 'namesAndCaptions' } as never, sharedPhoto(['t1'], false))
  const wire = JSON.parse((hidden.prepare('SELECT wire FROM intents').get() as { wire: string }).wire) as MediaSendWire
  assert.deepEqual([wire.mediaUrl, wire.isForwarded, wire.forwardSource, wire.imageCaption], [gs('chat_media/src/a.jpg'), undefined, undefined, undefined], 'names hidden: the same object')
})

test('a shared file keeps its name and size; an album keeps its order', () => {
  const value = db()
  insertForwardMedia(value, 'me', { id: 'op', source, targets: [{ chatId: 't1', messageId: 'F' }] } as never,
    { kind: 'file', metadata: {}, caption: '', isSilent: false, blind: false, parts: [], shared: { urls: [gs('chat_files/src/f.bin')], targets: ['t1'], name: 'report.pdf', size: 1234 } })
  const file = JSON.parse((value.prepare('SELECT wire FROM intents').get() as { wire: string }).wire) as MediaSendWire
  assert.deepEqual([file.mediaUrl, file.text, file.fileName, file.fileSize], [gs('chat_files/src/f.bin'), 'report.pdf', 'report.pdf', 1234])
  const album = db(), urls = [gs('chat_media/src/a.jpg'), gs('chat_media/src/b.jpg')]
  insertForwardMedia(album, 'me', { id: 'op', source, targets: [{ chatId: 't1', messageId: 'L' }] } as never,
    { kind: 'image', metadata: {}, caption: '', isSilent: false, blind: false, parts: [], shared: { urls, targets: ['t1'], name: '사진' } })
  assert.deepEqual(JSON.parse((album.prepare('SELECT wire FROM intents').get() as { wire: string }).wire).mediaKeys, urls)
})

test('what a shared copy may carry: this bucket\'s chat objects only, and bytes for any target not shared', () => {
  assert.doesNotThrow(() => forwardMediaDigest(sharedPhoto(['t1'], false)))
  for (const url of ['https://firebasestorage.googleapis.com/v0/b/x/o/y?token=t', 'gs://other/chat_media/src/a.jpg', gs('inquiry_files/i/a.jpg'), gs('chat_media/src/../a.jpg'), gs('channel_posts/c/a.jpg')]) {
    assert.throws(() => forwardMediaDigest({ ...sharedPhoto(['t1'], false), shared: { urls: [url], targets: ['t1'], name: '사진' } }), undefined, url)
  }
  assert.throws(() => forwardMediaDigest({ ...sharedPhoto([], false) }), undefined, 'no bytes and nothing shared')
  const value = db()
  assert.throws(() => insertForwardMedia(value, 'me', { id: 'op', source, targets: [{ chatId: 't2', messageId: 'Z' }] } as never, sharedPhoto(['t1'], false)), undefined, 'a target not shared needs bytes')
})
