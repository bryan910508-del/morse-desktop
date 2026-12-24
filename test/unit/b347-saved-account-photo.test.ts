import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { UserpicStore } from '../../src/main/storage/userpic-cache-table'
import { UserpicCache } from '../../src/main/accounts/userpic-cache'

// Backlog #347 (review 12-16 00:0x, the user: «데스크탑 버전 로그인할 때 왜 계정사진 안보여?»): the start screen's saved
// accounts are the ones not connected, and their photo came only from an open session (accountStates:
// session?.selfProfile.snapshot.photo), so it never showed. tdesktop reads each account's own data from local storage before
// the network (storage_account.cpp:3354-3376 readSelf ← main_account.cpp:196-198; written on a photo change,
// main_session.cpp:205-215; the userpic location in it, serialize_peer.cpp:161-162 · :223 · :450) and paints the userpic
// from the local cache. Morse's account cache file (userpics.sqlite, under the local key) already keeps the account's own
// photo address as last confirmed («user:<uid>») and its bytes; the start screen reads only that — no network.

const uid = 'abcdefghijklmnopqrstuvwxyz12'
const raw = 'https://firebasestorage.googleapis.com/v0/b/x/o/profile_images%2Fabc.jpg?alt=media'
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])

async function accountsWithPhoto(key: string, write = true): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'morse-b347-'))
  mkdirSync(join(directory, uid))
  const store = new UserpicStore(join(directory, uid, 'userpics.sqlite'), key)
  if (write) {
    store.execute({ kind: 'userpic-owner', owner: `user:${uid}`, raw })
    store.execute({ kind: 'userpic-write', key: UserpicCache.key(raw), mime: 'image/jpeg', data: jpeg })
  }
  store.close()
  return directory
}

test('B347-1 a saved account\'s own photo is read from its cache file, with no session', async () => {
  const { SavedAccountPhotos } = await import('../../src/main/accounts/saved-account-photos')
  const key = randomBytes(32).toString('hex'), directory = await accountsWithPhoto(key)
  try {
    const photos = new SavedAccountPhotos(directory, () => key)
    const url = photos.url(uid)
    assert.match(url ?? '', /^morse:\/\/app\/__userpic\/[0-9a-f]{48}$/)
    const token = url!.split('/').pop()!
    const response = photos.response(token, new Request('morse://app/x'))
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('Content-Type'), 'image/jpeg')
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), jpeg)
    assert.equal(photos.response('0'.repeat(48), new Request('morse://app/x')).status, 403, 'another token')
    assert.equal(photos.response(token, new Request('morse://app/x', { method: 'POST' })).status, 403)
    // Connected, the session's own photo is shown; what was read is let go and read again once it is not.
    photos.drop(uid)
    assert.equal(photos.response(token, new Request('morse://app/x')).status, 403)
    assert.equal(photos.url(uid), url)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('B347-2 no photo kept, a wrong key, a missing account or a bad uid: letters, as before', async () => {
  const { SavedAccountPhotos } = await import('../../src/main/accounts/saved-account-photos')
  const key = randomBytes(32).toString('hex')
  const empty = await accountsWithPhoto(key, false), kept = await accountsWithPhoto(key)
  try {
    assert.equal(new SavedAccountPhotos(empty, () => key).url(uid), null, 'an old saved sign-in never connected since')
    assert.equal(new SavedAccountPhotos(kept, () => randomBytes(32).toString('hex')).url(uid), null, 'a key that does not open it')
    assert.equal(new SavedAccountPhotos(kept, () => null).url(uid), null, 'no key yet')
    assert.equal(new SavedAccountPhotos(kept, () => key).url('zyxwvutsrqponmlkjihgfedcba98'), null, 'no such account')
    assert.equal(new SavedAccountPhotos(kept, () => key).url('../x'), null)
    // The file is only read: a key that does not open it leaves it as it was.
    const before = readFileSync(join(kept, uid, 'userpics.sqlite'))
    new SavedAccountPhotos(kept, () => randomBytes(32).toString('hex')).url(uid)
    assert.deepEqual(readFileSync(join(kept, uid, 'userpics.sqlite')), before)
  } finally { await rm(empty, { recursive: true, force: true }); await rm(kept, { recursive: true, force: true }) }
})

test('B347-3 the accounts list takes a saved account\'s photo from its cache when it has no session, and the picture route answers it', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /const savedAccountPhotos = new SavedAccountPhotos\(join\(app\.getPath\('userData'\), 'accounts'\), \(\) => localKey\?\.ready \? localKey\.hex\(\) : null, \(\) => \{ void publish\(\) \}\)/)
  assert.match(main, /const hidden = Boolean\(session\) \|\| !appLock \|\| appLock\.locked\n\s+if \(hidden\) savedAccountPhotos\.drop\(state\.uid\)\n\s+const url = photo\?\.status === 'ready' \? photo\.url : hidden \? null : savedAccountPhotos\.url\(state\.uid\)/)
  assert.match(main, /for \(const session of accounts\.all\) holders\.push\(\(\) => session\.selfProfile\.photoResponse\(token, request\)\)\n\s+holders\.push\(\(\) => savedAccountPhotos\.response\(token, request\)\)/)
})

// Review 12-16 00:1x: with the local passcode on, nothing of a saved account's photo shows before the unlock — tdesktop's
// passcode screen stands before the accounts list. Four walls: the passcode-sealed local key is not there until the
// passcode (no key: nothing read), the app lock reads and keeps nothing (accountStates), the lock screen is drawn before the
// start screen, and the picture route answers nothing while the screen is locked.
test('B347-4 under the app lock the start screen shows no saved account photo', async () => {
  const { SavedAccountPhotos } = await import('../../src/main/accounts/saved-account-photos')
  const key = randomBytes(32).toString('hex'), directory = await accountsWithPhoto(key)
  try {
    let unlocked = false
    const photos = new SavedAccountPhotos(directory, () => unlocked ? key : null)
    assert.equal(photos.url(uid), null, 'the passcode not entered: the key is not there, nothing is read')
    unlocked = true
    assert.ok(photos.url(uid), 'after the unlock it is read')
  } finally { await rm(directory, { recursive: true, force: true }) }
  const main = readFileSync('src/main/index.ts', 'utf8'), window = readFileSync('src/renderer/src/window/main-window.tsx', 'utf8')
  assert.match(main, /const hidden = Boolean\(session\) \|\| !appLock \|\| appLock\.locked/)
  assert.match(main, /holders\.push\(\(\) => savedAccountPhotos\.response\(token, request\)\)/)
  const route = main.slice(main.indexOf('if (url.hostname === \'app\' && url.pathname.startsWith(`/${userpicRoute}/`)) {'))
  assert.match(route, /^[^\n]*\n\s+if \(shutdown !== 'running' \|\| screenLocked \|\|/)
  assert.ok(window.indexOf('if (locked) return <><LockScreen />') >= 0 && window.indexOf('if (locked) return <><LockScreen />') < window.indexOf('return <><Intro />'), 'the lock screen before the start screen')
  assert.match(readFileSync('src/main/platform/local-data-key.ts', 'utf8'), /hex\(\): string \{\n\s+if \(!this\.key\) throw/)
})
