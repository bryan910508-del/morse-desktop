import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { PeerPhotoAlbum } from '../../src/main/accounts/peer-photo-album'
import { ProfilePhotoUpload } from '../../src/main/accounts/profile-photo-upload'
import { photoFileThere } from '../../src/main/network/photo-file'
import { storageBucket } from '../../src/main/media/media-document'
import { executeProfileUpload } from '../../src/main/storage/profile-photo-upload-table'
import type { PeerPhotoCommand } from '../../src/main/storage/peer-photo-table'

// #856 (the review 12-24): an old profile photo may be deleted from the server by another device. Before one is chosen the server is asked whether its file is
// there, and a row without it goes without a word. It is the same file by its place in the storage, whatever token an address carries.
const realFetch = globalThis.fetch
after(() => { globalThis.fetch = realFetch })
const jpeg = new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x02, 0x00, 0x02, 0x00, 0x01, 0x01, 0x11, 0x00, 0xff, 0xda, 0x00, 0x02]), Buffer.alloc(4), Buffer.from([0xff, 0xd9])]))
const auth = () => ({ signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }) }) as never
// The photo server: gone — not there; refused — an answer that says nothing of the file. Each request is noted as the file's name, with «?» where it only asks.
function storage(gone: string[], refused: string[] = []): string[] {
  const asked: string[] = []
  globalThis.fetch = (async (url: string) => {
    const at = new URL(url), name = decodeURIComponent(at.pathname.split('/o/')[1]!).split('/').at(-1)!.replace('.jpg', ''), whole = at.searchParams.get('alt') === 'media'
    asked.push(whole ? name : `${name}?`)
    if (gone.includes(name)) return new Response('', { status: 404 })
    if (refused.includes(name)) return new Response('', { status: 400 })
    return new Response(whole ? jpeg : '{}', { status: 200 })
  }) as typeof fetch
  return asked
}
const address = (uid: string, name: string, token = 't'): string => `https://firebasestorage.googleapis.com/v0/b/${storageBucket}/o/${encodeURIComponent(`profile_photos/${uid}/${name}.jpg`)}?alt=media&token=${token}`

test('only the server saying «not there» is a no', async () => {
  storage(['a'], ['b']); const credentials = auth()
  assert.deepEqual(await Promise.all(['a', 'b', 'c'].map(name => photoFileThere(credentials, `profile_photos/u/${name}.jpg`))), [false, null, true])
  globalThis.fetch = (async () => { throw new TypeError('fetch failed') }) as typeof fetch; assert.equal(await photoFileThere(credentials, 'profile_photos/u/a.jpg'), null)
})

async function album(uid: string, current: string, stored: string[]) {
  const forgot: string[] = [], photos = new PeerPhotoAlbum(auth(), async command => { const asked = command as PeerPhotoCommand; if (asked.kind === 'peer-photo-forget') forgot.push(asked.raw); return (asked.kind === 'peer-photos-read' ? stored : null) as never }, () => {})
  const { count } = await photos.open(uid, current)
  return { photos, forgot, count, show: async (index: number) => { const step = await photos.show(uid, index); return step && { ...step, url: Boolean(step.url) } } }
}

test('a person\'s album passes over the ones that are gone, and forgets them under every address of the file', async () => {
  const asked = storage(['p2', 'p4']), at = (name: string, token?: string): string => address('peer1', name, token)
  const one = await album('peer1', at('p0'), [at('p0', 'older'), at('p1'), at('p2'), at('p2', 'older'), at('p3'), at('p4')])
  assert.equal(one.count, 5, 'one file, one picture')
  assert.deepEqual(await one.show(1), { url: true, index: 1, count: 5 })
  assert.deepEqual(await one.show(2), { url: true, index: 2, count: 4 }, 'the one after it, in its place'); assert.ok(asked.includes('p3')); assert.deepEqual(one.forgot, [at('p2'), at('p2', 'older')])
  assert.deepEqual(await one.show(3), { url: false, index: 2, count: 3 }, 'nothing further: the one on screen stays'); assert.deepEqual(one.forgot.slice(2), [at('p4')])
  assert.deepEqual(await one.show(1), { url: true, index: 1, count: 3 }); assert.equal(await one.show(3), null); one.photos.dispose()
  // Held on this device, and deleted since: asked all the same. Going back, the one before it.
  storage(['p1']); const again = await album('peer1', at('p0'), [at('p1'), at('p3')])
  storage([]); await again.show(1); await again.show(2); storage(['p1'])
  assert.deepEqual(await again.show(1), { url: true, index: 0, count: 2 }); assert.deepEqual(again.forgot, [at('p1')]); again.photos.dispose()
})

test('one that could not be brought is not taken for gone: its row stays', async () => {
  const at = (name: string): string => address('peer2', name); storage([], ['q1'])
  const one = await album('peer2', at('q0'), [at('q1'), at('q2')])
  assert.deepEqual(await one.show(1), { url: false, index: 0, count: 2, why: 'failed' }); assert.deepEqual(one.forgot, []); assert.deepEqual(await one.show(1), { url: true, index: 1, count: 2 }); one.photos.dispose()
  const viewer = readFileSync('src/renderer/src/ui/photo-viewer.tsx', 'utf8')
  assert.match(viewer, /if \(value\) \{ setCount\(Math\.max\(1, value\.count\)\); setIndex\(value\.index\) \}\n\s+if \(!value \|\| value\.why\) \{ setError\(value\?\.why === 'failed'/)
})

const schema = (table: string): string => new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\([\\s\\S]+?\\);`).exec(readFileSync('src/main/storage/delivery-worker.ts', 'utf8'))![0]
const id = (n: number): string => `${n}0000000-0000-4000-8000-000000000000`
async function mine(...photos: number[]) {
  const db = new Database(':memory:'); db.exec(schema('profile_photo_upload')); db.exec(schema('profile_photo_history'))
  for (const n of photos) db.prepare('INSERT INTO profile_photo_history(id,url,source,sha256,md5,applied_at) VALUES(?,?,?,?,?,?)').run(id(n), address('me1', id(n)), Buffer.from(jpeg), createHash('sha256').update(jpeg).digest('hex'), createHash('md5').update(jpeg).digest('base64'), n)
  const upload = new ProfilePhotoUpload('me1', auth(), async (command, validate) => { validate?.(); return executeProfileUpload(db, 'me1', command) }, { validate() {}, changed() {}, completed() {}, apply: async () => {} })
  await upload.load()
  return { upload, rows: () => upload.snapshot.history.map(photo => Number(photo.id[0])).sort(), kept: () => (db.prepare('SELECT count(*) AS n FROM profile_photo_history').get() as { n: number }).n }
}

test('my old photos: the ones without a file leave the list when it is opened', async () => {
  const own = await mine(1, 2, 3, 4, 5, 6, 7), asked = storage([id(2), id(6)], [id(3)])
  await own.upload.checkHistory(); assert.deepEqual(own.rows(), [1, 3, 4, 5, 7]); assert.equal(own.kept(), 5); assert.equal(own.upload.snapshot.message, ''); assert.equal(asked.length, 7); assert.ok(asked.every(name => name.endsWith('?')), 'asked, not brought')
  await own.upload.checkHistory(); assert.equal(asked.length, 7, 'not again within a minute')
  const settings = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8'); assert.match(settings, /if \(oldPhotos\) void window\.morse\.checkProfilePhotoHistory\(accountUid\)/)
})

test('one pressed before that: gone, it is not prepared and says so; there, or not known, it goes on as before', async () => {
  const own = await mine(1, 2, 3); storage([id(2)], [id(3)])
  await assert.rejects(own.upload.historyAction({ id: id(2), action: 'restore', version: '1:1' }), /이 사진은 더 이상 볼 수 없습니다/); assert.deepEqual(own.rows(), [1, 3]); assert.equal(own.upload.snapshot.status, 'none')
  await own.upload.historyAction({ id: id(3), action: 'restore', version: '1:1' }); assert.deepEqual([own.upload.snapshot.status, own.upload.snapshot.id], ['ready', id(3)])
  // A photo under way is not disturbed by the look.
  storage([id(1)]); await own.upload.checkHistory(); assert.equal(own.kept(), 2)
})
