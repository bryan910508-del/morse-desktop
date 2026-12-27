import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { photoAnswers, photoPrivacyValue } from '../../src/shared/profile-photo'
import { signedPhotoPath } from '../../src/main/accounts/profile-photo'
import { PhotoAddresses } from '../../src/main/accounts/photo-addresses'
import { storageBucket } from '../../src/main/media/media-document'

// Backlog #170 B · C Desktop (review 12-02 22:5x ⑤; plan reports/desktop/2026-12-02-plan-170c-desktop.md, server plan
// reports/server/2026-12-02-plan-170-photo-privacy-server.md «C 다듬음» 22:4x): the server keeps the picture rule —
// profilePhotosFor({uids ≤ 100}) answers {photos: [{uid, url, version, expiresAt}]}, a V4 signed URL for an hour to those
// who may see it and url '' to the rest (tdesktop: the server never sends user.photo to whom the rule hides it,
// settings_privacy_security.cpp:858-861). Desktop asks it for other people's pictures while the server's switch
// profile_photo_privacy is on, takes only a signed URL of that person's profile_photos/<uid>/ in our bucket, fetches it
// as it is (no Firebase token on it), keeps the picture under path + version (an hourly new URL is not a new picture),
// and offers 개인정보 › «프로필 사진» (everyone · contacts · nobody, B153 privacy.photo; syncPrivacySettings photoPrivacy).

const signed = (uid: string, file = 'a.jpg', extra = '') => `https://storage.googleapis.com/${storageBucket}/profile_photos/${uid}/${file}?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Credential=sa%2F20261202%2Fauto%2Fstorage%2Fgoog4_request&X-Goog-Date=20261202T120000Z&X-Goog-Expires=3600&X-Goog-SignedHeaders=host&X-Goog-Signature=ab12${extra}`

test('P-1 my rule as stored: everyone · nobody kept, anything else «contacts» (B153 §2)', () => {
  assert.equal(photoPrivacyValue('everyone'), 'everyone')
  assert.equal(photoPrivacyValue('nobody'), 'nobody')
  assert.equal(photoPrivacyValue('contacts'), 'contacts')
  assert.equal(photoPrivacyValue(undefined), 'contacts')
  assert.equal(photoPrivacyValue('everybody'), 'contacts')
})

test('P-2 a signed URL is taken only for that person\'s picture in our bucket, with the signing query alone', () => {
  assert.equal(signedPhotoPath(signed('u1'), 'u1'), 'profile_photos/u1/a.jpg')
  assert.equal(signedPhotoPath(signed('u2'), 'u1'), null, 'another person\'s picture')
  assert.equal(signedPhotoPath(signed('u1').replace('storage.googleapis.com', 'evil.example'), 'u1'), null)
  assert.equal(signedPhotoPath(signed('u1').replace('https:', 'http:'), 'u1'), null)
  assert.equal(signedPhotoPath(signed('u1').replace('storage.googleapis.com', 'storage.googleapis.com:8443'), 'u1'), null)
  assert.equal(signedPhotoPath(signed('u1').replace(storageBucket, 'other-bucket'), 'u1'), null)
  assert.equal(signedPhotoPath(signed('u1', 'a.jpg', '&response-content-disposition=attachment'), 'u1'), null, 'no query beyond the signature')
  assert.equal(signedPhotoPath(signed('u1').replace(/&X-Goog-Signature=ab12$/, ''), 'u1'), null, 'unsigned')
  assert.equal(signedPhotoPath(signed('u1', '..'), 'u1'), null)
  assert.equal(signedPhotoPath(signed('u1', 'a%2Fb.jpg'), 'u1'), null, 'one file under the person, no deeper')
  assert.equal(signedPhotoPath(`https://firebasestorage.googleapis.com/v0/b/${storageBucket}/o/profile_photos%2Fu1%2Fa.jpg?alt=media&token=t`, 'u1'), null, 'a token URL is the document path\'s, not this one')
})

test('P-3 the answer: one row per uid asked, url and version both or neither', () => {
  const row = (uid: string, over: Record<string, unknown> = {}) => ({ uid, url: signed(uid), version: '1700000000000001', expiresAt: 1_000_000, ...over })
  assert.deepEqual(photoAnswers({ photos: [row('a'), row('b', { url: '', version: '' })] }, ['a', 'b']).map(item => [item.uid, item.version]), [['a', '1700000000000001'], ['b', '']])
  assert.throws(() => photoAnswers({ photos: [row('c')] }, ['a']), 'not asked')
  assert.throws(() => photoAnswers({ photos: [row('a'), row('a')] }, ['a']))
  assert.throws(() => photoAnswers({ photos: [row('a', { version: '' })] }, ['a']), 'a picture without a version')
  assert.throws(() => photoAnswers({ photos: [row('a', { url: '', version: '9' })] }, ['a']))
  assert.throws(() => photoAnswers({ photos: [row('a', { expiresAt: 'soon' })] }, ['a']))
  assert.throws(() => photoAnswers({}, ['a']))
})

test('P-4 asked together, at most 100 a call; kept until ten minutes before the end; a refused URL is asked again', async () => {
  const calls: string[][] = []
  let clock = 0
  const addresses = new PhotoAddresses('me', async uids => {
    calls.push(uids)
    return { photos: uids.map(uid => uid === 'hidden' ? { uid, url: '', version: '', expiresAt: clock + 3600_000 } : { uid, url: signed(uid), version: '7', expiresAt: clock + 3600_000 }) }
  }, async () => true, () => clock)
  const many = Array.from({ length: 150 }, (_, i) => `p${i}`)
  const got = await Promise.all(many.map(uid => addresses.get(uid)))
  assert.deepEqual(calls.map(list => list.length), [100, 50])
  assert.deepEqual(got[0], { kind: 'signed', url: signed('p0'), path: 'profile_photos/p0/a.jpg', version: '7' })
  assert.deepEqual(await addresses.get('hidden'), { kind: 'hidden' })
  assert.equal(await addresses.get('me'), null, 'my own picture keeps its own path')
  calls.length = 0
  clock = 49 * 60_000; await addresses.get('p1'); assert.equal(calls.length, 0, 'held')
  clock = 51 * 60_000; await addresses.get('p1'); assert.deepEqual(calls, [['p1']], 'asked again near its end')
  calls.length = 0
  addresses.forget('p2'); await addresses.get('p2'); assert.deepEqual(calls, [['p2']])
})

test('P-5 the switch off, a failed call or a URL of the wrong shape', async () => {
  let asked = 0
  const off = new PhotoAddresses('me', async () => { asked++; return { photos: [] } }, async () => false, () => 0)
  assert.equal(await off.get('a'), null, 'off: the document\'s path, as before')
  assert.equal(asked, 0)
  const failing = new PhotoAddresses('me', async () => { throw new Error('down') }, async () => true, () => 0)
  // Bundle 0315 security pass P2 (b0315-photo-rule-closed): once the rule is read on, no answer is «unknown», never the document's path.
  assert.deepEqual(await failing.get('a'), { kind: 'unknown' }, 'no answer: nothing new is drawn')
  const wrong = new PhotoAddresses('me', async uids => ({ photos: uids.map(uid => ({ uid, url: signed('someone-else'), version: '1', expiresAt: 3600_000 })) }), async () => true, () => 0)
  assert.deepEqual(await wrong.get('a'), { kind: 'hidden' }, 'a URL not of this person is not drawn')
})

test('P-6 wired: switch, session, the loader, my rule and the settings row; the window stays off the network', () => {
  const sw = readFileSync('src/main/api/feature-switch.ts', 'utf8')
  assert.match(sw, /profile_photo_privacy: 'profilePhotoPrivacy'/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /registerPhotoAddresses\(credentials, this\.photoAddresses\)/)
  assert.match(session, /callMorseFunction\(credentials, 'profilePhotosFor', \{ uids \}/)
  const loader = readFileSync('src/main/accounts/profile-photo.ts', 'utf8')
  assert.match(loader, /const address = await photoAddressesFor\(this\.auth\)\?\.get\(this\.uid\)/)
  assert.match(loader, /owner\.signed \? \{\} : \{ Authorization: `Firebase \$\{authorization\.idToken\}`/, 'no token on a signed URL')
  assert.match(loader, /cache\?\.read\(owner\.key, /)
  assert.match(loader, /userpicCacheFor\(this\.auth\)\?\.write\(owner\.key, /)
  assert.match(loader, /rememberImage\(owner\.key, bytes, mime\)/)
  const tools = readFileSync('src/main/api/account-tools.ts', 'utf8')
  // Review 12-03 15:3x ★1: the rule goes as the «photo» key's object ({mode, alwaysShareWith, neverShareWith}).
  assert.match(tools, /\{ \[`\$\{key\}Privacy`\]: \{ mode: privacyWireMode\(key, value\.mode\)/)
  const settings = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(settings, /\{photoRule && <Entry icon=\{<ImageIcon size=\{20\} \/>\} label=\{tr\('프로필 사진'\)\}/)
  const html = readFileSync('src/renderer/index.html', 'utf8')
  assert.match(html, /img-src 'self' data: morse:\/\/app;/)
  assert.doesNotMatch(html, /storage\.googleapis\.com/, 'main fetches the picture; the window gets morse://app')
})
