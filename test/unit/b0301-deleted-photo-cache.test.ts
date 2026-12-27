import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { FirestoreDocument } from '../../src/main/network/firestore-values'
import type { MediaResource } from '../../src/main/media/media-document'
import type { MessagePosition } from '../../src/shared/model'
import * as deleted from '../../src/main/media/deleted-photo-cache'

// Review 12-02 15:3x ① (P3 ③, plan reports/desktop/2026-12-02-plan-p3-deleted-message-cache.md, settled «tdesktop 꼴 그대로»):
// a message gone from the room takes its pictures out of this device's cache, as tdesktop's Data::Session does — every
// destroyed item's static photos are scheduled (notifyItemsAboutToBeDestroyed → schedulePhotoCacheClear,
// data/data_session.cpp:2406-2434), and once the queue runs (SingleQueuedInvokation :333) a photo no other item still points
// to (photoHasItemReferences :2464-2467) has every size's cache key removed and its loading stopped (clearPhotoCache
// :2469-2473 → PhotoData::clearLocalCache, data_photo.cpp:208-222). A document (video, file, voice) keeps its cache, as
// there. Gone means: out of the room's newest page while still inside it (not pushed out at its old end by newer ones),
// an older row's document watch finding no document, or deleted for this person (hidden).
const load = async (): Promise<typeof deleted> => deleted
const doc = (id: string, seconds: number): FirestoreDocument => ({ name: `projects/p/databases/(default)/documents/chats/c/messages/${id}`, fields: { s: { integerValue: String(seconds) } } })
const position = (value: FirestoreDocument): MessagePosition => ({ seconds: Number((value.fields.s as { integerValue: string }).integerValue), nanoseconds: 0, id: value.name.slice(value.name.lastIndexOf('/') + 1) })
const map = (docs: FirestoreDocument[]): Map<string, FirestoreDocument> => new Map(docs.map(value => [value.name, value]))
const image = (path: string, extra: Partial<MediaResource> = {}): MediaResource => ({ summary: { index: 0, kind: 'image', name: '', available: true, blind: false }, path, ...extra })

test('D-1 gone from the newest page: inside it, not pushed out at its old end', async () => {
  const m = await load()
  const [a, b, c, d, e] = [doc('a', 1), doc('b', 2), doc('c', 3), doc('d', 4), doc('e', 5)]
  // A full page of three: c deleted, a older one back-filled — c is gone.
  assert.deepEqual(m.goneFromLatest([e, d, c], map([e, d, b]), 3, position).map(value => value.name), [c.name])
  // A newer one arrives: c is pushed out at the old end — not gone.
  assert.deepEqual(m.goneFromLatest([e, d, c], map([doc('f', 6), e, d]), 3, position), [])
  // A page that is not full: whatever left it was deleted.
  assert.deepEqual(m.goneFromLatest([b, a], map([b]), 3, position).map(value => value.name), [a.name])
  // Nothing held before (a new listen, a reconnect that emptied it): nothing gone.
  assert.deepEqual(m.goneFromLatest([], map([e]), 3, position), [])
})

test('D-2 a message\'s own photos, every size the device keeps; not a video, a file, a sticker or another room\'s object', async () => {
  const m = await load()
  assert.deepEqual(m.photoCachePaths([image('chat_media/c/p1.jpg')]), ['chat_media/c/p1.jpg', 'chat_media/c/p1@m.jpg', 'chat_media/c/p1@x.jpg'])
  assert.deepEqual(m.photoCachePaths([image('chat_media/c/p2.gif')]), ['chat_media/c/p2.gif'], 'no server copies for it')
  const other = (kind: 'video' | 'file' | 'sticker' | 'voice'): MediaResource => ({ ...image(`chat_media/c/${kind}.bin`), summary: { index: 0, kind, name: '', available: true, blind: false } })
  assert.deepEqual(m.photoCachePaths([other('video'), other('file'), other('sticker'), other('voice')]), [])
  assert.deepEqual(m.photoCachePaths([image('chat_media/other/p3.jpg', { shared: { chatId: 'other', messageId: 'x' } })]), [], 'a forward\'s shared object stays')
  assert.deepEqual(m.photoCachePaths([{ ...image(''), path: null }]), [])
})

test('D-3 the queue: one run per turn, paths still in use stay, each message\'s pictures forgotten, at most 256 a call, nothing once closed', async () => {
  const m = await load()
  const deleted: string[][] = [], forgotten: string[] = [], runs: (() => void)[] = []
  const queue = new m.DeletedPhotoCache({ delete: paths => { deleted.push(paths) } }, { forgetMessage: (chat, id) => { forgotten.push(`${chat}/${id}`) } }, run => { runs.push(run) })
  queue.schedule('c', [{ messageId: 'a', paths: ['p/a.jpg', 'p/a@m.jpg'] }], () => false)
  queue.schedule('c', [{ messageId: 'b', paths: ['p/a.jpg', 'p/b.jpg'] }], path => path === 'p/b.jpg')
  assert.equal(runs.length, 1, 'one run for the turn')
  assert.deepEqual(deleted, [], 'nothing before the run')
  runs[0]!()
  assert.deepEqual(forgotten, ['c/a', 'c/b'])
  assert.deepEqual(deleted, [['p/a.jpg', 'p/a@m.jpg']], 'p/b.jpg is still in use; p/a.jpg once')
  const many = Array.from({ length: 300 }, (_, index) => `p/${index}.jpg`)
  queue.schedule('c', [{ messageId: 'm', paths: many }], () => false)
  runs[1]!()
  assert.deepEqual(deleted.slice(1).map(paths => paths.length), [256, 44])
  queue.schedule('c', [{ messageId: 'z', paths: ['p/z.jpg'] }], () => false)
  queue.close()
  runs[2]?.()
  assert.equal(deleted.length, 3, 'closed: nothing more')
})

test('D-4 the room wires it: the newest page, the older rows\' watches, a deletion for this person; the previews let go; the account closes it', () => {
  const reader = readFileSync('src/main/accounts/history-reader.ts', 'utf8')
  assert.match(reader, /const gone = goneFromLatest\(this\.top, entries, this\.limit, doc => rawPosition\(doc, this\.dialog\.summary\.id\)\)/)
  assert.match(reader, /this\.photosGone\(gone\)/)
  assert.match(reader, /gone: docs => this\.photosGone\(docs\)/)
  assert.match(reader, /hiddenChanged\(\): void \{\n[^\n]*\n\s*this\.photosGone\(this\.newlyHidden\(\)\)/)
  const groups = readFileSync('src/main/accounts/row-groups.ts', 'utf8')
  assert.match(groups, /else \{ const gone = rows\.get\(name\); rows\.delete\(name\); if \(gone\) removed\.push\(gone\) \}/)
  assert.match(groups, /if \(removed\.length\) host\.gone\?\.\(removed\)/)
  const previews = readFileSync('src/main/media/photo-previews.ts', 'utf8')
  assert.match(previews, /forgetMessage\(chatId: string, messageId: string\): void \{/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /this\.deletedPhotos = new DeletedPhotoCache\(this\.mediaFiles, this\.photoPreviews\)/)
  assert.match(session, /\(gone, inUse\) => this\.deletedPhotos\.schedule\(chatId, gone, inUse\)/)
  assert.match(session, /this\.deletedPhotos\.close\(\); this\.photoPreviews\.close\(\)/)
})
