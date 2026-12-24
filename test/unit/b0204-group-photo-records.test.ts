import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { executeGroupPhotoUpload, type GroupPhotoUploadRecord } from '../../src/main/storage/group-photo-upload-table'
import { GroupPhotoUpload } from '../../src/main/accounts/group-photo-upload'

// Review 11-30 18:0x ③ (2-04 release review, gaps-4 #13 observation): the group photo record was one per account
// (group-photo-upload-table.ts read LIMIT 2 → conflict), so the new-group step's photo discarded another group's
// leftover record (photos.ts replacePhoto) or failed while that one was committing. tdesktop keeps one upload per peer:
// PeerPhoto::upload clears only an upload already held for that same peer before adding its own (api_peer_photo.cpp
// :331-356, _uploads api_peer_photo.h:158), so one group's pending photo never touches another's. Morse: one live record per group; and a create answered 'done'
// (made, not yet listed) still uploads the chosen photo, as ChatCreateDone always does (add_contact_box.cpp:100-104).

const schema = /CREATE TABLE IF NOT EXISTS group_photo_uploads \([^;]+\);/.exec(readFileSync('src/main/storage/delivery-worker.ts', 'utf8'))![0]
function db(): Database.Database { const value = new Database(':memory:'); value.exec(schema); return value }
const jpeg = (): Uint8Array => new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x40, 0x00, 0x40, 0x01, 0x01, 0x11, 0x00, 0xff, 0xda, 0x00, 0x02, 0x00, 0x00, 0x00, 0x00, 0xff, 0xd9])
const A = '0f4c1f7e-3c2b-4e6a-9c1d-2b7a4f8e9d10', B = '1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d'
const photo = (n: number): string => `${n}0000000-0000-4000-8000-000000000000`
const request = (id: string, chatId: string) => ({ id, chatId, version: '1:1', title: chatId === A ? 'A' : 'B' })
const live = (value: unknown): GroupPhotoUploadRecord[] => (Array.isArray(value) ? value : value ? [value] : []) as GroupPhotoUploadRecord[]

test('①-a two groups keep a record each; closing one leaves the other', () => {
  const store = db()
  executeGroupPhotoUpload(store, { kind: 'group-photo-upload-create', request: request(photo(1), A), bytes: jpeg() })
  executeGroupPhotoUpload(store, { kind: 'group-photo-upload-create', request: request(photo(2), B), bytes: jpeg() })
  assert.deepEqual(live(executeGroupPhotoUpload(store, { kind: 'group-photo-upload-read' })).map(record => record.chatId).sort(), [A, B].sort())
  executeGroupPhotoUpload(store, { kind: 'group-photo-upload-discard', id: photo(2), from: 'upload' })
  assert.deepEqual(live(executeGroupPhotoUpload(store, { kind: 'group-photo-upload-read' })).map(record => record.id), [photo(1)])
  // One group still holds one: a second photo for A waits for the first to close.
  assert.throws(() => executeGroupPhotoUpload(store, { kind: 'group-photo-upload-create', request: request(photo(3), A), bytes: jpeg() }))
})

test('①-b a leftover record of one group does not block another group, nor show as its pending photo', async () => {
  const store = db()
  executeGroupPhotoUpload(store, { kind: 'group-photo-upload-create', request: request(photo(1), A), bytes: jpeg() })
  const upload = new GroupPhotoUpload('me', { signal: new AbortController().signal } as never, () => {}, () => { throw new Error('offline') },
    async command => executeGroupPhotoUpload(store, command) as never, () => {})
  await upload.refresh()
  const blocked = (chatId: string): boolean => (upload as unknown as { blocked(chatId: string): boolean }).blocked(chatId)
  assert.equal(typeof (upload as unknown as { blocked: unknown }).blocked, 'function')
  assert.equal(blocked(A), true)
  assert.equal(blocked(B), false)
  const snapshot = upload.snapshot as unknown as { groups?: Record<string, { pending: { id: string } | null }> }
  assert.equal(snapshot.groups?.[A]?.pending?.id, photo(1))
  assert.equal(snapshot.groups?.[B], undefined)
})

test('①-c the new-group photo goes by its own group: no discard of another group, and a create answered done still uploads', () => {
  const photos = readFileSync('src/renderer/src/app/photos.ts', 'utf8')
  assert.match(photos, /snapshot: \(\) => groupPhotoFor\(desktop\.value\?\.groupPhotoUpload, binding\.chatId\)/)
  assert.match(photos, /snapshot: \(\) => groupPhotoFor\(desktop\.value\?\.groupPhotoUpload, chatId\)/)
  const box = readFileSync('src/renderer/src/boxes/group-boxes.tsx', 'utf8')
  assert.match(box, /if \(photo && \(result === 'listed' \|\| result === 'done'\)\) void uploadNewGroupPhoto\(accountUid, chatId, photo, result === 'listed' \? 5000 : 60000\)/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /this\.groupPhotoUpload\.blocked\(binding\.chatId\)/)
})
