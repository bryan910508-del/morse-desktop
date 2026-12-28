import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { PhotoAddresses, registerPhotoAddresses, sharedSwitch, type PhotoAddress } from '../../src/main/accounts/photo-addresses'
import { ProfilePhoto } from '../../src/main/accounts/profile-photo'
import { registerUserpicCache, type UserpicCache } from '../../src/main/accounts/userpic-cache'
import { holdsImage, rememberImage } from '../../src/main/accounts/userpic-images'
import { storageBucket } from '../../src/main/media/media-document'

// Bundle 0315 security pass P2 (reports/desktop/2026-12-03-0315-bundle-security.md; #170 B · C): the server's picture
// rule failed open — a failed switch read, the screen lock or a failed call turned it «off», and a picture the server
// now hides was drawn again from what this device kept under the document's address (memory, cache file, the last
// confirmed picture, a notification's picture). Now: once the rule has been read on it stays on until read off; not
// knowing draws nothing new; a hidden answer takes that person's kept pictures away; notifications ask the same rule;
// the photo album only asks whether the person may be seen and never forgets older pictures for it.
const signed = (uid: string) => `https://storage.googleapis.com/${storageBucket}/profile_photos/${uid}/a.jpg?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Credential=c&X-Goog-Date=d&X-Goog-Expires=3600&X-Goog-SignedHeaders=host&X-Goog-Signature=s`

test('R-1 on once, a read that fails or the lock keep it on: the held answer, else unknown — never the document', async () => {
  const states: (boolean | null)[] = [true, null, null]
  let clock = 0
  const addresses = new PhotoAddresses('me', async uids => ({ photos: uids.map(uid => ({ uid, url: signed(uid), version: '1', expiresAt: 3600_000 })) }), async () => states.shift() ?? null, () => clock)
  assert.equal((await addresses.get('a'))?.kind, 'signed')
  clock = 2 * 3600_000
  assert.equal((await addresses.get('a'))?.kind, 'signed', 'an old answer, not the document')
  assert.deepEqual(await addresses.get('b'), { kind: 'unknown' } as PhotoAddress)
  assert.notEqual(addresses.peek('b'), 'off')
})

test('R-2 never read yet and not readable: the document, as before; a uid the answer leaves out is unknown, not off', async () => {
  const unread = new PhotoAddresses('me', async () => ({ photos: [] }), async () => null, () => 0)
  assert.equal(await unread.get('a'), null)
  const partial = new PhotoAddresses('me', async () => ({ photos: [] }), async () => true, () => 0)
  assert.deepEqual(await partial.get('a'), { kind: 'unknown' })
})

test('R-3 the switch: one read for many asks, a failure is unknown and kept a few seconds', async () => {
  let reads = 0, fail = false, clock = 0
  const read = sharedSwitch(async () => { reads++; if (fail) throw new Error('down'); return true }, () => clock)
  assert.deepEqual(await Promise.all([read(), read(), read()]), [true, true, true])
  assert.equal(reads, 1)
  clock = 61_000; fail = true
  assert.equal(await read(), null); assert.equal(await read(), null)
  assert.equal(reads, 2, 'the failure is kept')
  clock = 72_000; fail = false
  assert.equal(await read(), true); assert.equal(reads, 3)
})

test('R-4 a hidden answer takes the person\'s kept picture away — memory, cache file, last confirmed', async () => {
  const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 't', appCheckToken: 'a' }) } as never
  const forgot: string[] = [], confirmed: [string, string | null][] = []
  registerUserpicCache(auth, { read: async () => null, write: () => {}, forget: (raw: string) => forgot.push(raw), confirm: (owner: string, raw: string | null) => confirmed.push([owner, raw]), known: () => '', load: async () => {}, keptRule: () => null } as unknown as UserpicCache)
  registerPhotoAddresses(auth, { get: async () => ({ kind: 'hidden' }), peek: () => 'unknown', forget: () => {} } as unknown as PhotoAddresses)
  const raw = `gs://${storageBucket}/profile_photos/peer1/old.jpg`
  rememberImage(raw, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]), 'image/jpeg')
  const photo = new ProfilePhoto('peer1', auth, () => {}, '__contact-photo')
  await photo.select(raw)
  assert.equal(photo.snapshot.status, 'none')
  assert.equal(photo.hiddenByRule, true)
  assert.equal(holdsImage(raw), false)
  assert.deepEqual(forgot, [raw])
  assert.deepEqual(confirmed, [['user:peer1', null]])
})

test('R-5 wired: the lock is unknown; notices ask the rule; the album gates without forgetting', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /\(\) => this\.closed \|\| this\.locked \? Promise\.resolve\(null\) : this\.photoPrivacyRead\(\)/)
  assert.match(session, /const rule = this\.photoAddresses\.peek\(peerUid\)/)
  const album = readFileSync('src/main/accounts/peer-photo-album.ts', 'utf8')
  assert.match(album, /'__profile-photo', \{[\s\S]*?\}, 'gate'\)/)
  assert.match(album, /there === false && !photo\.hiddenByRule/)
  const table = readFileSync('src/main/storage/userpic-cache-table.ts', 'utf8')
  assert.match(table, /case 'userpic-forget':/)
})
