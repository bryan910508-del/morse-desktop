import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { forwardJobPartsTable, forwardJobsTable } from '../../src/main/storage/forward-job-protocol'
import { executeForwardBatch } from '../../src/main/storage/forward-batch-table'
import { executeUpload } from '../../src/main/storage/upload-table'
import { forwardHeaderShown } from '../../src/main/storage/forward-media-table'
import { storageBucket } from '../../src/main/media/media-document'
import { textDigest, textDigestMatches } from '../../src/main/messaging/text-identity'
import type { MediaSendWire } from '../../src/shared/model'
import type { PreparedForwardMedia } from '../../src/main/storage/forward-media-protocol'
import type { UploadDescriptor } from '../../src/main/storage/upload-protocol'

// Review 16:5x ④ (Android found it: a picture forwarded with the names or the captions hidden failed whole at its store
// check): a copy with an option goes all the way — into the queue, its bytes up, its wire finished for the socket — and
// its pending bubble says nothing of a forward when the names were hidden (B263: no «Forwarded from» on the server either).
const me = 'RAk6me', chat = 'chat1'
const png = (seed: number): Uint8Array => new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.alloc(64, seed)]))
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const md5 = (bytes: Uint8Array) => createHash('md5').update(bytes).digest('base64')
function db(): Database.Database {
  const value = new Database(':memory:')
  value.exec(`CREATE TABLE forward_receipts (operation_id TEXT PRIMARY KEY, request_digest TEXT NOT NULL, content_digest TEXT NOT NULL);
    CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT);
    CREATE TABLE upload_parts (intent_id TEXT NOT NULL, part_index INTEGER NOT NULL, descriptor TEXT NOT NULL, source BLOB NOT NULL, url TEXT, PRIMARY KEY(intent_id,part_index));`)
  value.exec(forwardJobsTable); value.exec(forwardJobPartsTable)
  return value
}
const photo = (seed: number, caption: string): PreparedForwardMedia => {
  const bytes = png(seed)
  return { kind: 'image', metadata: { mediaWidthPx: 64, mediaHeightPx: 64 }, caption, isSilent: false, blind: false,
    parts: [{ name: 'photo.png', contentType: 'image/png', extension: 'png', sha256: sha(bytes), md5: md5(bytes), bytes }] }
}
const row = (value: Database.Database, id: string) => value.prepare('SELECT wire,digest,state,upload,forward_operation_id FROM intents WHERE id=?').get(id) as
  { wire: string; digest: string; state: string; upload: string; forward_operation_id: string | null }

for (const drop of [undefined, 'names', 'namesAndCaptions'] as const) {
  test(`a forwarded picture with ${drop ?? 'no option'} goes into the queue, up and out`, () => {
    const value = db(), id = `M${drop ?? 'kept'}`
    executeForwardBatch(value, me, { kind: 'enqueue-forward-batch',
      request: { id: `op-${id}`, sources: [{ chatId: 'src', messageId: 's1', version: '1:0' }], targets: [{ chatId: chat, messageIds: [id] }], ...(drop ? { drop } : {}) },
      content: [{ kind: 'media', media: photo(4, '바다') }] } as never)
    assert.equal(row(value, id).state, 'uploading')
    const upload = JSON.parse(row(value, id).upload) as UploadDescriptor
    assert.equal(upload.path, `chat_media/${chat}/${id}.png`)
    // The bytes the queue gives the uploader are the ones it took.
    const source = executeUpload(value, me, { kind: 'upload-source', id, index: 0 }) as Buffer
    assert.equal(sha(source), upload.sha256)
    const url = `https://firebasestorage.googleapis.com/v0/b/${storageBucket}/o/${encodeURIComponent(upload.path)}?alt=media&token=t1`
    executeUpload(value, me, { kind: 'upload-complete', id, index: 0, url })
    executeUpload(value, me, { kind: 'upload-ready', id })
    const done = row(value, id), wire = JSON.parse(done.wire) as MediaSendWire
    assert.equal(done.state, 'queued')
    assert.equal(wire.mediaUrl, url)
    assert.equal(done.digest, textDigest(wire), 'the identity the server answers with is the one of this wire')
    assert.ok(textDigestMatches(wire, done.digest))
    assert.equal(wire.isForwarded, drop ? undefined : true)
    assert.deepEqual(wire.forwardSource, drop ? undefined : { kind: 'chat', roomId: 'src', messageId: 's1' })
    assert.equal(wire.imageCaption, drop === 'namesAndCaptions' ? undefined : '바다')
    assert.equal(forwardHeaderShown(wire, done.forward_operation_id), !drop, 'the pending bubble says «전달된 메시지» only when the copy says so')
  })
}

test('a message of one\'s own, or one put back after a refusal, is no forward in the pending list', () => {
  const plain = { id: 'a', chatId: chat, senderId: me, type: 'text', text: 'x', isSilent: false, isEncrypted: false, protocolVersion: 3 } as const
  assert.equal(forwardHeaderShown(plain, null), false)
  assert.equal(forwardHeaderShown({ ...plain, isForwarded: true }, 'op1'), true)
  assert.equal(forwardHeaderShown(plain, 'op1'), false)
})
