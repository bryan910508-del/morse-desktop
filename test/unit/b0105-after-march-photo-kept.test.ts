// Carried from the line after March (tests of 2c360f98).
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { PhotoAddresses, registerPhotoAddresses, type PhotoAddress } from '../../src/main/accounts/photo-addresses'
import { ProfilePhoto, signedKey } from '../../src/main/accounts/profile-photo'
import { registerUserpicCache, UserpicCache } from '../../src/main/accounts/userpic-cache'
import { forgetImages, holdsImage, rememberImage } from '../../src/main/accounts/userpic-images'
import { storageBucket } from '../../src/main/media/media-document'
import { UserpicStore } from '../../src/main/storage/userpic-cache-table'
// Backlog #275 (contracts/profile-photo-rule-cache.md; user 12-14 04:3x «텔래그램이라 똑같이해라»): a start of the app showed
// every person's picture as initials until the server's picture rule (#170 C) answered again, because the cache file was
// read only after that answer. Telegram draws the userpic it has from its cache before the network (tdesktop
// file_download.cpp:250-251 · :318-330 tryLoadLocal, the key already in its local peer data). Now the rule's answer is
// kept per account; a start draws from it and the cache file at once, a «hidden» answer takes the picture and its cache
// file away, a person never answered waits as before, and sign-out empties what was kept.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const raw = `gs://${storageBucket}/profile_photos/peer1/old.jpg`
const kept = { path: 'profile_photos/peer1/a.jpg', version: '3' }
const signedURL = (uid: string) => `https://storage.googleapis.com/${storageBucket}/profile_photos/${uid}/a.jpg?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Credential=c&X-Goog-Date=d&X-Goog-Expires=3600&X-Goog-SignedHeaders=host&X-Goog-Signature=s`
const ticks = async (count = 8) => { for (let index = 0; index < count; index++) await new Promise(resolve => setImmediate(resolve)) }
function account(rules: { uid: string; path: string | null; version: string | null; hidden: number }[]) {
  const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 't', appCheckToken: 'a' }) } as never
  const forgot: string[] = [], rows = new Map<string, Uint8Array>([[UserpicCache.key(signedKey(kept)), new Uint8Array(png)]])
  const cache = new UserpicCache(async <T>(command: { kind: string; key?: string }): Promise<T> => {
    if (command.kind === 'userpic-owners') return [] as T
    if (command.kind === 'photo-rules') return rules as T
    if (command.kind === 'userpic-read') { const data = rows.get(command.key!); return (data ? { mime: 'image/png', data } : null) as T }
    if (command.kind === 'userpic-forget') { forgot.push(command.key!); rows.delete(command.key!) }
    return null as T
  })
  registerUserpicCache(auth, cache)
  return { auth, cache, forgot, rows }
}

test('ⓐ a start draws the kept answer\'s picture from the cache file before the rule answers', async () => {
  forgetImages()
  const { auth, cache } = account([{ uid: 'peer1', ...kept, hidden: 0 }])
  await cache.load()
  registerPhotoAddresses(auth, new PhotoAddresses('me', () => new Promise(() => {}), () => new Promise(() => {}), Date.now))
  const photo = new ProfilePhoto('peer1', auth, () => {}, '__contact-photo')
  void photo.select(raw)
  await ticks()
  assert.equal(photo.snapshot.status, 'ready', 'drawn with no answer from the server')
  assert.equal((photo as unknown as { drawnKey: string }).drawnKey, signedKey(kept), 'B590: the unlock restores what was drawn by the key it is kept under')
  // A row coming back in the same run draws it in the same frame, the rule not answered yet.
  const again = new ProfilePhoto('peer1', auth, () => {}, '__contact-photo')
  assert.equal(again.attach(raw), true)
})
test('ⓑ a «hidden» answer takes the drawn picture away and its cache file with it', async () => {
  forgetImages()
  const { auth, cache, forgot, rows } = account([{ uid: 'peer1', ...kept, hidden: 0 }])
  await cache.load()
  let open!: (on: boolean) => void
  const switchRead = new Promise<boolean>(resolve => { open = resolve })
  registerPhotoAddresses(auth, new PhotoAddresses('me', async uids => ({ photos: uids.map(uid => ({ uid, url: '', version: '', expiresAt: Date.now() + 3600_000 })) }), () => switchRead, Date.now))
  const photo = new ProfilePhoto('peer1', auth, () => {}, '__contact-photo')
  const done = photo.select(raw)
  await ticks()
  assert.equal(photo.snapshot.status, 'ready')
  open(true); await done
  assert.equal(photo.snapshot.status, 'none')
  assert.equal(photo.hiddenByRule, true)
  assert.equal(holdsImage(signedKey(kept)), false, 'out of memory')
  assert.ok(forgot.includes(UserpicCache.key(signedKey(kept))), 'out of the cache file')
  assert.equal(rows.has(UserpicCache.key(signedKey(kept))), false)
})
test('ⓒ a person never answered waits for the rule as before; an answer that comes is kept', async () => {
  forgetImages()
  const { auth, cache } = account([])
  await cache.load()
  rememberImage(signedKey(kept), png, 'image/png')
  registerPhotoAddresses(auth, new PhotoAddresses('me', () => new Promise(() => {}), () => new Promise(() => {}), Date.now))
  const photo = new ProfilePhoto('peer1', auth, () => {}, '__contact-photo')
  assert.equal(photo.attach(raw), false)
  void photo.select(raw)
  await ticks()
  assert.equal(photo.snapshot.status, 'loading', 'nothing drawn before the answer')
  const keptAnswers: [string, PhotoAddress][] = []
  const Addresses = PhotoAddresses as unknown as new (...args: unknown[]) => PhotoAddresses
  const addresses = new Addresses('me', async (uids: string[]) => ({ photos: uids.map(uid => ({ uid, url: uid === 'a' ? signedURL(uid) : '', version: uid === 'a' ? '7' : '', expiresAt: Date.now() + 3600_000 })) }),
    async () => true, Date.now, undefined, (uid: string, address: PhotoAddress) => keptAnswers.push([uid, address]))
  await Promise.all([addresses.get('a'), addresses.get('b')])
  assert.deepEqual(keptAnswers.map(([uid, address]) => [uid, address.kind, address.kind === 'signed' ? `${address.path}#${address.version}` : '']),
    [['a', 'signed', 'profile_photos/a/a.jpg#7'], ['b', 'hidden', '']])
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /this\.switchMemory\('profile_photo_privacy'\), \(uid, address\) => this\.userpics\.keepRule\(uid, address\)\)/)
})
test('ⓓ the kept answers live in the account\'s cache file and sign-out or account removal empties them', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'morse-rules-'))
  try {
    const store = new UserpicStore(join(dir, 'userpics.sqlite'), randomBytes(32).toString('hex'), () => 1)
    store.execute({ kind: 'photo-rule', uid: 'a', rule: { path: 'profile_photos/a/a.jpg', version: '7' } } as never)
    store.execute({ kind: 'photo-rule', uid: 'b', rule: 'hidden' } as never)
    assert.deepEqual(store.execute({ kind: 'photo-rules' } as never), [
      { uid: 'a', path: 'profile_photos/a/a.jpg', version: '7', hidden: 0 }, { uid: 'b', path: null, version: null, hidden: 1 }])
    store.execute({ kind: 'userpic-clear' })
    assert.deepEqual(store.execute({ kind: 'photo-rules' } as never), [])
    store.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
  const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  assert.match(worker, /case 'photo-rules': case 'photo-rule':[^\n]*return userpics\.execute\(command\)/)
  assert.match(worker, /if \(command\.purge\) \{ userpics\.clear\(\)/)
  const avatars = readFileSync('src/main/accounts/dialog-avatars.ts', 'utf8')
  assert.match(avatars, /const raw = this\.direct\.get\(id\)\?\.drawnKey/)
})
