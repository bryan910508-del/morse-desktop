import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { openEncryptedDatabase } from '../../src/main/storage/encrypted-database'
import { UserpicStore, type UserpicCommand } from '../../src/main/storage/userpic-cache-table'
import { registerUserpicCache, UserpicCache } from '../../src/main/accounts/userpic-cache'
import { ProfilePhoto } from '../../src/main/accounts/profile-photo'
import { forgetImages } from '../../src/main/accounts/userpic-images'
import { SavedAccountPhotos } from '../../src/main/accounts/saved-account-photos'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'

// #505 (user's capture on 0.241.60): the start screen's saved accounts still show letters. Their photo comes from each
// account's own cache file (#347), and that file could lack it: (1) pictures in memory are shared by every account of the
// app, and one drawn from memory was never written to the file of the account that drew it — two accounts that talk to each
// other leave each other's photo out, at every start; (2) an account's own photo gave way with the oldest pictures; (3) one
// failed read was remembered as «no photo». tdesktop's accounts each keep their own cache (Storage::Account::cacheKey,
// storage_account.cpp:1909-1916), and an account's own data is written apart from it (writeSelf, :3377).
const bucket = 'talky-a38c3.firebasestorage.app'
const address = (uid: string): string => `gs://${bucket}/profile_photos/${uid}/p.png`
const picture = (fill: number, length = 64): Buffer => {
  const bytes = Buffer.alloc(length, fill)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 40, 0, 0, 0, 40]).copy(bytes)
  return bytes
}
const settle = () => new Promise(resolve => setTimeout(resolve, 20))
function folder(...uids: string[]): string {
  const directory = mkdtempSync(join(tmpdir(), 'morse-b505-'))
  for (const uid of uids) mkdirSync(join(directory, uid))
  return directory
}
const fileOf = (directory: string, uid: string): string => join(directory, uid, 'userpics.sqlite')

test('#505-1: an account\'s own photo drawn from what another account has in memory is kept in its own file', async () => {
  const key = randomBytes(32).toString('hex'), directory = folder('anna', 'boris')
  forgetImages()
  try {
    // Anna's file holds the photo of Boris, whom she talks to; the file of Boris's account has only the address.
    const stores = Object.fromEntries(['anna', 'boris'].map(uid => [uid, new UserpicStore(fileOf(directory, uid), key)])) as Record<string, UserpicStore>
    stores.anna!.execute({ kind: 'userpic-write', key: UserpicCache.key(address('boris')), mime: 'image/png', data: picture(7) })
    stores.boris!.execute({ kind: 'userpic-owner', owner: 'user:boris', raw: address('boris') })
    const drawBy = async (account: string): Promise<ProfilePhoto> => {
      const auth = { signal: new AbortController().signal, authorize: () => Promise.reject(new Error('no network')) } as unknown as ReadCredentials
      registerUserpicCache(auth, new UserpicCache(<T>(command: UserpicCommand) => Promise.resolve(stores[account]!.execute(command) as T)))
      const photo = new ProfilePhoto('boris', auth, () => {})
      await photo.select(address('boris')); await settle()
      return photo
    }
    assert.equal((await drawBy('anna')).snapshot.status, 'ready')
    assert.equal((await drawBy('boris')).snapshot.status, 'ready', 'at once, from memory')
    for (const store of Object.values(stores)) store.close()
    assert.ok(new SavedAccountPhotos(directory, () => key).url('boris'), 'the next start has it with no connection')
  } finally { forgetImages(); rmSync(directory, { recursive: true, force: true }) }
})

test('#505-2: an account\'s own photo does not give way to newer pictures of other people', () => {
  const key = randomBytes(32).toString('hex'), directory = folder('boris')
  try {
    let now = 1
    const store = new UserpicStore(fileOf(directory, 'boris'), key, () => now++, { bytes: 200, entries: 3 }, 'boris')
    store.execute({ kind: 'userpic-owner', owner: 'user:boris', raw: address('boris') })
    store.execute({ kind: 'userpic-write', key: UserpicCache.key(address('boris')), mime: 'image/png', data: picture(7) })
    for (let index = 0; index < 10; index++) store.execute({ kind: 'userpic-write', key: UserpicCache.key(`peer${index}`), mime: 'image/png', data: picture(index) })
    assert.equal(store.execute({ kind: 'userpic-usage' }), 64 * 3, 'the limit stands')
    assert.ok(store.execute({ kind: 'userpic-read', key: UserpicCache.key('peer9') })); assert.equal(store.execute({ kind: 'userpic-read', key: UserpicCache.key('peer7') }), null)
    store.close()
    assert.ok(new SavedAccountPhotos(directory, () => key).url('boris'))
  } finally { rmSync(directory, { recursive: true, force: true }) }
  assert.match(readFileSync('src/main/storage/delivery-worker.ts', 'utf8'), /new UserpicStore\(join\(directory, 'userpics\.sqlite'\), key, undefined, undefined, uid\)/)
})

test('#505-3: a file that cannot be read at first — held by another Morse, or closed to this one — is read again by itself', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const key = randomBytes(32).toString('hex'), directory = folder('boris'), file = fileOf(directory, 'boris')
  try {
    const store = new UserpicStore(file, key)
    store.execute({ kind: 'userpic-owner', owner: 'user:boris', raw: address('boris') })
    store.execute({ kind: 'userpic-write', key: UserpicCache.key(address('boris')), mime: 'image/png', data: picture(7) })
    store.close()
    const held = () => { const other = openEncryptedDatabase(file, key); other.pragma('locking_mode = EXCLUSIVE'); other.exec('BEGIN EXCLUSIVE'); return () => { other.exec('ROLLBACK'); other.close() } }
    // Windows has no such bits: a file closed to its owner is made on the others only.
    const closed = () => { chmodSync(file, 0); return () => chmodSync(file, 0o600) }
    for (const block of process.platform === 'win32' ? [held] : [held, closed]) {
      let again = 0
      const photos = new SavedAccountPhotos(directory, () => key, () => { again++ }), release = block()
      assert.equal(photos.url('boris'), null)
      release()
      assert.equal(photos.url('boris'), null, 'not at every drawing of the list: a file is not opened over and over')
      assert.equal(again, 0); t.mock.timers.tick(5000)
      assert.equal(again, 1, 'the list is asked for again with nothing else changing')
      const url = photos.url('boris')
      assert.ok(url)
      const hold = block(); t.mock.timers.tick(60_000)
      assert.equal(photos.url('boris'), url, 'what was read stays')
      hold(); assert.equal(again, 1)
    }
    // One that never opens is not asked for without end.
    let again = 0
    const photos: SavedAccountPhotos = new SavedAccountPhotos(directory, () => key, () => { again++; photos.url('boris') })
    const release = held(); photos.url('boris'); for (let tick = 0; tick < 20; tick++) t.mock.timers.tick(5000); release()
    assert.equal(again, 6)
  } finally { rmSync(directory, { recursive: true, force: true }) }
})

// What the user saw (12-21 20:04, the update's button pressed): the app was closing — every account's session gone, so the
// window drew the start screen with «signed-in» rows and buttons that answer nothing, and the picture address refuses while
// closing: letters. A closing app sends its window nothing more; it goes as it last was.
test('#505-4: once the accounts begin to close the window is sent no more states', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /async function publish\(\): Promise<void> \{\n\s+if \(accountsClosing\) return\n/)
  const quit = main.slice(main.indexOf("app.on('before-quit'")), set = quit.indexOf('accountsClosing = true')
  assert.ok(set > quit.indexOf("shutdown = 'running'") && set < quit.indexOf('authentication?.close()'), 'after the drafts are safe — a quit given up goes on as before — and before the first account closes')
  assert.equal(main.split('accountsClosing = ').length, 3, 'declared once and set once')
})
