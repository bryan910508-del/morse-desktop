import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, afterEach, beforeEach, mock, test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { SelfProfileSession } from '../../src/main/accounts/self-profile'
import { ProfileWriteFailure } from '../../src/main/network/firestore-rpc'
import { ProfileDisplayWriteFailure, type ProfileDisplayEdit } from '../../src/main/network/profile-display-write'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { storageBucket } from '../../src/main/media/media-document'
import { executeProfileUpload, profileUploadPath, type ProfileUploadCommand } from '../../src/main/storage/profile-photo-upload-table'

// #861 (reports/marketing/2026-12-24-screen-texts-2.md, 22): a save of the profile whose answer never came shut out every save of the name, the bio
// and the photo until the app was opened again — and a photo's, whose record is kept on this computer, after that too.
const realFetch = globalThis.fetch
after(() => { globalThis.fetch = realFetch })
beforeEach(() => { mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_800_000_000_000 }) })
afterEach(() => { mock.timers.reset() })
const uid = 'me1', photoId = '10000000-0000-4000-8000-000000000000'
const url = `https://firebasestorage.googleapis.com/v0/b/${storageBucket}/o/${encodeURIComponent(profileUploadPath(uid, photoId))}?alt=media&token=t1`
const settled = async (): Promise<void> => { for (let turn = 0; turn < 40; turn++) await new Promise(resolve => setImmediate(resolve)) }
const pass = async (ms: number): Promise<void> => { mock.timers.tick(ms); await settled() }
const jpeg = (): Uint8Array => new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x02, 0x00, 0x02, 0x00, 0x01, 0x01, 0x11, 0x00, 0xff, 0xda, 0x00, 0x02, 0, 0, 0, 0, 0xff, 0xd9])
const schema = (table: string): string => new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\([\\s\\S]+?\\);`).exec(readFileSync('src/main/storage/delivery-worker.ts', 'utf8'))![0]

type Outcome = 'ok' | 'lost' | 'landed' | 'refused'
// The server's profile, the account's connection to it, and what each write meets: 'lost' never got there, 'landed' did and its answer was lost.
function scene(prepare: (db: Database.Database) => void = () => {}) {
  const db = new Database(':memory:'); db.exec(schema('profile_photo_upload')); db.exec(schema('profile_photo_history')); prepare(db)
  const server = { seconds: 1, displayName: '옛 이름', bio: '옛 소개', photoURL: '' }
  const said: [boolean, string][] = [], reads: number[] = []
  let next: Outcome = 'ok', readable = true, listening: (() => void) | null = null, writes = 0
  const doc = (): FirestoreDocument => ({ name: `${documents}/users/${uid}`, updateTime: { seconds: String(server.seconds), nanos: 0 }, fields: {
    userId: { stringValue: 'me_id' }, displayName: { stringValue: server.displayName }, bio: { stringValue: server.bio }, photoURL: { stringValue: server.photoURL } } } as unknown as FirestoreDocument)
  const change = (fields: Partial<typeof server>, heard = true): void => { Object.assign(server, fields, { seconds: server.seconds + 1 }); if (heard) listening?.() }
  const write = (fields: Partial<typeof server>, version: string, failure: (uncertain: boolean) => Error): void => {
    writes++
    const outcome = next; next = 'ok'
    if (outcome === 'refused' || (outcome !== 'lost' && version !== `${server.seconds}:0`)) throw failure(false)
    if (outcome !== 'lost') change(fields, outcome === 'ok')
    if (outcome !== 'ok') throw failure(true)
  }
  const open = () => {
    let gone = false
    return { close: () => { gone = true; listening = null },
      watch: (_target: unknown, _signal: unknown, events: { snapshot(rows: Map<string, FirestoreDocument>): void }) => {
        listening = () => { if (!gone) events.snapshot(new Map([[doc().name, doc()]])) }
        const first = listening; setImmediate(() => first()); return () => {} },
      getDocument: async () => { reads.push(Date.now()); if (gone || !readable) throw new Error('cut'); return doc() },
      saveBio: async (_uid: string, old: FirestoreDocument, bio: string, _signal: unknown, sending: () => void) => { sending(); write({ bio }, `${old.updateTime!.seconds}:0`, uncertain => new ProfileWriteFailure(uncertain)) },
      saveProfileDisplay: async (_uid: string, edit: ProfileDisplayEdit, _signal: unknown, _validate: unknown, before: () => Promise<void> = async () => {}) => { await before()
        write(edit.kind === 'name' ? { displayName: edit.edit.displayName } : { photoURL: edit.kind === 'photo' ? edit.url : '' }, edit.edit.version, uncertain => new ProfileDisplayWriteFailure(uncertain, uncertain ? '확인' : '거절')) } }
  }
  const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }) } as never
  const profile = new SelfProfileSession(uid, auth, () => {}, async (command: ProfileUploadCommand, validate?: () => void) => { validate?.(); return executeProfileUpload(db, uid, command) },
    () => {}, (saved, message) => { said.push([saved, message]) }, open as never)
  // The photo is on the photo server already: applying it reads it there first.
  globalThis.fetch = (async () => { const bytes = Buffer.from(jpeg()); return new Response(JSON.stringify({ bucket: storageBucket, name: profileUploadPath(uid, photoId), size: String(bytes.length), md5Hash: createHash('md5').update(bytes).digest('base64'),
    generation: '1', contentType: 'image/jpeg', downloadTokens: 't1', metadata: { ownerUid: uid, morseUploadId: photoId, morseSourceSHA256: createHash('sha256').update(bytes).digest('hex') } }), { status: 200 }) }) as typeof fetch
  return { db, server, said, reads, profile, change, meet: (outcome: Outcome) => { next = outcome }, blind: (on: boolean) => { readable = !on }, writes: () => writes,
    version: () => profile.snapshot.profile!.version, stage: () => (db.prepare('SELECT stage FROM profile_photo_upload').get() as { stage: string } | undefined)?.stage ?? null,
    kept: () => (db.prepare('SELECT count(*) AS n FROM profile_photo_history').get() as { n: number }).n,
    connect: async () => { profile.connection(true); await settled() }, cut: async () => { profile.connection(false); await settled() } }
}
const checking = '저장 결과를 확인하고 있습니다.', nameSaved = '이름을 저장했습니다. 대화 상대에게는 잠시 뒤 바뀐 이름이 보여요.'

test('a name whose answer never came: nothing is shut out, and what became of it is said once it can no longer land', async () => {
  const it = scene(); await it.connect()
  it.meet('lost')
  assert.deepEqual(await it.profile.saveName({ version: it.version(), displayName: '새 이름' }), { status: 'uncertain', message: checking })
  await settled(); assert.deepEqual(it.said, [])
  // The bio is saved meanwhile, which the app used to refuse until it was opened again.
  assert.equal((await it.profile.save({ version: it.version(), bio: '새 소개' })).status, 'saved')
  await settled(); await pass(33000)
  assert.deepEqual(it.said, [[false, '이름을 저장하지 못했습니다.']]); assert.equal(it.server.displayName, '옛 이름'); assert.equal(it.server.bio, '새 소개')
})

test('with nothing else changed it waits out the write, reads once, and only then says it was not saved', async () => {
  const it = scene(); await it.connect(); it.meet('lost')
  assert.equal((await it.profile.save({ version: it.version(), bio: '새 소개' })).message, checking)
  await pass(30000); assert.deepEqual([it.said, it.reads.length], [[], 0], 'it may still land')
  await pass(3000); assert.deepEqual(it.said, [[false, '소개를 저장하지 못했습니다.']]); assert.equal(it.reads.length, 1); assert.equal(it.profile.snapshot.result, 'rejected')
  await pass(600000); assert.equal(it.reads.length, 1, 'nothing is read for after that')
})

test('one that was carried out is said to be saved, and is not sent again', async () => {
  const it = scene(); await it.connect(); it.meet('landed')
  assert.equal((await it.profile.saveName({ version: it.version(), displayName: '새 이름' })).status, 'uncertain')
  await pass(33000)
  assert.deepEqual(it.said, [[true, nameSaved]]); assert.equal(it.writes(), 1)
  assert.equal(it.profile.snapshot.profile?.displayName, '새 이름', 'the profile shown is the one read, though the stream had not told of it')
})

test('the connection lost in the middle: read as soon as it is back', async () => {
  const it = scene(); await it.connect(); it.meet('landed')
  const saving = it.profile.saveName({ version: it.version(), displayName: '새 이름' })
  await it.cut(); assert.equal((await saving).status, 'uncertain'); assert.deepEqual(it.said, [])
  await it.connect(); assert.deepEqual(it.said, [[true, nameSaved]]); assert.equal(it.reads.length, 0, 'the first reading of the new connection tells')
  assert.equal((await it.profile.saveName({ version: it.version(), displayName: '또 다른 이름' })).status, 'saved')
})

test('a reading that fails is tried again, and a new save of the same thing takes the old one’s place', async () => {
  const it = scene(); await it.connect(); it.meet('lost'); it.blind(true)
  await it.profile.saveName({ version: it.version(), displayName: '새 이름' })
  await pass(33000); assert.deepEqual([it.said, it.reads.length], [[], 1])
  it.blind(false); await pass(60000); assert.deepEqual(it.said, [[false, '이름을 저장하지 못했습니다.']])
  it.meet('lost'); await it.profile.saveName({ version: it.version(), displayName: '새 이름' })
  assert.equal((await it.profile.saveName({ version: it.version(), displayName: '새 이름 둘' })).status, 'saved')
  await settled(); await pass(120000); assert.equal(it.said.length, 1, 'said of the second one by its own answer')
})

test('taking the photo off, the same', async () => {
  const it = scene(); it.server.photoURL = 'https://example.invalid/old.jpg'; await it.connect(); it.meet('lost')
  assert.equal((await it.profile.clearPhoto({ version: it.version() })).message, '결과를 확인하고 있습니다.')
  await pass(33000); assert.deepEqual(it.said, [[false, '프로필 사진을 삭제하지 못했습니다.']])
})

const kept = (stage: string) => (db: Database.Database): void => {
  executeProfileUpload(db, uid, { kind: 'profile-upload-create', id: photoId, bytes: jpeg() })
  executeProfileUpload(db, uid, { kind: 'profile-upload-state', id: photoId, from: 'upload', stage: 'ready', url })
  if (stage === 'committing') executeProfileUpload(db, uid, { kind: 'profile-upload-state', id: photoId, from: 'ready', stage })
}
for (const [outcome, applied] of [['landed', true], ['lost', false]] as const) {
  test(`a photo being put on whose answer never came (${outcome})`, async () => {
    const it = scene(kept('ready')); await it.connect(); it.meet(outcome)
    assert.equal(await it.profile.photoUpload.action({ id: photoId, action: 'apply', version: it.version() }), 'checking')
    await settled(); assert.equal(it.stage(), 'committing')
    // Nothing is shut out meanwhile. The write names the version it changes: on a profile the photo did reach, it is refused, not written over it.
    assert.equal((await it.profile.save({ version: it.version(), bio: '새 소개' })).status, applied ? 'rejected' : 'saved')
    await settled(); await pass(33000)
    assert.deepEqual(it.said, [[applied, applied ? '프로필 사진을 바꿨습니다.' : '프로필 사진을 바꾸지 못했습니다.']])
    assert.deepEqual([it.stage(), it.kept()], [null, applied ? 1 : 0]); assert.equal(it.profile.photoUpload.blocked, false)
  })
  test(`one an earlier run of the app left like that (${outcome}) is settled quietly`, async () => {
    const it = scene(kept('committing')); if (applied) it.server.photoURL = url
    await settled(); await it.connect(); if (!applied) await pass(33000)
    assert.deepEqual([it.stage(), it.kept()], [null, applied ? 1 : 0]); assert.equal(it.profile.photoUpload.blocked, false); assert.deepEqual(it.said, [])
  })
}
test('a photo left waiting on this computer does not shut out the name', async () => {
  const it = scene(kept('ready')); await it.connect()
  assert.equal((await it.profile.saveName({ version: it.version(), displayName: '새 이름' })).status, 'saved'); assert.equal(it.stage(), 'ready')
})
