import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { forwardJobPartsTable } from '../../src/main/storage/forward-job-protocol'
import { executeForward } from '../../src/main/storage/forward-table'
import { insertForwardMedia } from '../../src/main/storage/forward-media-table'
import { executeForwardBatch } from '../../src/main/storage/forward-batch-table'
import type { MediaSendWire } from '../../src/shared/model'
import type { PreparedForwardMedia } from '../../src/main/storage/forward-media-protocol'

// F-forward decision 3 (contracts/F-forward-draft.md «검토 정함 2»): names hidden is a copy with neither isForwarded nor
// forwardSource — the server then writes no «Forwarded from» header (B263), and nothing changes on the server. Captions
// hidden drops the caption as well (tdesktop NoNamesAndCaptions, data_types.h:392-396).
const me = 'RAk6me', chat = 'chat1'
const png = (seed: number): Uint8Array => new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.alloc(64, seed)]))
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const md5 = (bytes: Uint8Array) => createHash('md5').update(bytes).digest('base64')
function db(): Database.Database {
  const value = new Database(':memory:')
  value.exec(`CREATE TABLE forward_receipts (operation_id TEXT PRIMARY KEY, request_digest TEXT NOT NULL, content_digest TEXT NOT NULL);
    CREATE TABLE forward_jobs (operation_id TEXT PRIMARY KEY, content TEXT NOT NULL, targets TEXT NOT NULL, next INTEGER NOT NULL DEFAULT 0, created_at REAL NOT NULL);
    CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT);
    CREATE TABLE upload_parts (intent_id TEXT NOT NULL, part_index INTEGER NOT NULL, descriptor TEXT NOT NULL, source BLOB NOT NULL, url TEXT, PRIMARY KEY(intent_id,part_index));`)
  value.exec(forwardJobPartsTable)
  return value
}
const wires = (value: Database.Database): MediaSendWire[] => (value.prepare('SELECT wire FROM intents ORDER BY sequence').all() as { wire: string }[]).map(row => JSON.parse(row.wire))
const source = { chatId: 'src', messageId: 's1', version: '1:0' }
const photo = (seed: number, caption = '바다'): PreparedForwardMedia => {
  const bytes = png(seed)
  return { kind: 'image', metadata: { mediaWidthPx: 64, mediaHeightPx: 64 }, caption, isSilent: false, blind: false,
    parts: [{ name: 'photo.png', contentType: 'image/png', extension: 'png', sha256: sha(bytes), md5: md5(bytes), bytes }] }
}

test('names kept: the copy says it was forwarded and from what, as before', () => {
  const value = db()
  executeForwardBatch(value, me, { kind: 'enqueue-forward-batch', request: { id: 'b0', sources: [source], targets: [{ chatId: chat, messageIds: ['F0'] }] },
    content: [{ kind: 'text', text: '안녕', isSilent: false }] } as never)
  assert.equal(wires(value)[0]!.isForwarded, true)
  assert.deepEqual(wires(value)[0]!.forwardSource, { kind: 'chat', roomId: 'src', messageId: 's1' })
})

test('names dropped: text, a picture and a sticker reference go as the person\'s own messages', () => {
  const batch = db()
  executeForwardBatch(batch, me, { kind: 'enqueue-forward-batch', request: { id: 'b1', sources: [source, { ...source, messageId: 's2' }], targets: [{ chatId: chat, messageIds: ['F1', 'F2'] }], drop: 'names' },
    content: [{ kind: 'text', text: '안녕', isSilent: false }, { kind: 'media', media: photo(1) }] } as never)
  for (const wire of wires(batch)) assert.deepEqual([wire.isForwarded, wire.forwardSource], [undefined, undefined], wire.type)
  assert.equal(wires(batch)[1]!.imageCaption, '바다', 'the caption stays while only the names are dropped')
  const text = db()
  executeForward(text, me, { kind: 'enqueue-forward', request: { id: 't1', source, targets: [{ chatId: chat, messageId: 'T1' }], drop: 'names' } as never, text: '안녕', isSilent: false })
  assert.equal(wires(text)[0]!.isForwarded, undefined)
  const bytes = png(2), reference = db()
  insertForwardMedia(reference, me, { id: 'r1', source, targets: [{ chatId: chat, messageId: 'R1' }], drop: 'names' } as never, { kind: 'sticker', metadata: {}, caption: '', isSilent: false, blind: false,
    parts: [{ name: '스티커', contentType: 'image/png', extension: 'png', sha256: sha(bytes), md5: md5(bytes), bytes }], sticker: { id: sha(bytes), kind: 'png' } })
  assert.deepEqual([wires(reference)[0]!.isForwarded, wires(reference)[0]!.forwardSource, wires(reference)[0]!.stickerId], [undefined, undefined, sha(bytes)])
})

test('names and captions dropped: the picture goes with no caption', () => {
  const value = db()
  insertForwardMedia(value, me, { id: 'c1', source, targets: [{ chatId: chat, messageId: 'C1' }], drop: 'namesAndCaptions' } as never, photo(3))
  const wire = wires(value)[0]!
  assert.deepEqual([wire.isForwarded, wire.imageCaption], [undefined, undefined])
})
