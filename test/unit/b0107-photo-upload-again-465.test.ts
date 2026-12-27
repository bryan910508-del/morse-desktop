import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { ProfilePhotoUpload } from '../../src/main/accounts/profile-photo-upload'
import { GroupPhotoUpload } from '../../src/main/accounts/group-photo-upload'
import { ChannelPhotoUpload } from '../../src/main/accounts/channel-photo-upload'
import { executeProfileUpload } from '../../src/main/storage/profile-photo-upload-table'
import { executeGroupPhotoUpload } from '../../src/main/storage/group-photo-upload-table'
import { executeChannelPhotoUpload } from '../../src/main/storage/channel-photo-upload-table'
import { uploadAttachment } from '../../src/main/network/media-upload-api'
import { uploadStoryPhoto } from '../../src/main/network/story-photo-upload-api'
import { uploadInquiryAttachment } from '../../src/main/network/inquiry-photo-upload-api'
import { storyPhotoPath } from '../../src/main/media/story-photo-upload-record'
import { storageBucket } from '../../src/main/media/media-document'

// #465 (the user, Russia 12-21), the rest of the table: on a line to the photo server that breaks, an upload goes on from where the
// server has it, as tdesktop's Uploader does, instead of being lost with the first cut.
const realFetch = globalThis.fetch
after(() => { globalThis.fetch = realFetch })
type Step = { kind: 'get' | 'start' | 'query' | 'bytes'; offset: number; size: number }
// The photo server: resumable uploads by name. `line` says for each request whether it is cut before it gets there, or its answer lost.
function storage(line: (step: Step, nth: number) => 'ok' | 'cut' | 'lost') {
  const files = new Map<string, { head: Record<string, unknown>; bytes: Buffer; final: boolean }>(), steps: Step[] = []
  const cut = (): Error => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) })
  const body = (name: string) => { const file = files.get(name)!; return JSON.stringify({ ...file.head, bucket: storageBucket, name, size: String(file.bytes.length), md5Hash: createHash('md5').update(file.bytes).digest('base64'), generation: '1', metageneration: '1', downloadTokens: 'tok' }) }
  globalThis.fetch = (async (url: string, init: { method: string; headers: Record<string, string>; body?: string | Uint8Array }) => {
    if (String(url).includes('prepareMorseChatMedia')) return new Response(JSON.stringify({ result: { ok: true, chatId: 'c1' } }), { status: 200 })
    const at = new URL(url), command = init.headers['X-Goog-Upload-Command'], name = at.searchParams.get('name') ?? decodeURIComponent(at.pathname.split('/o/')[1] ?? '')
    const step: Step = { kind: init.method === 'GET' ? 'get' : command === 'start' ? 'start' : command === 'query' ? 'query' : 'bytes', offset: Number(init.headers['X-Goog-Upload-Offset'] ?? 0), size: typeof init.body === 'string' ? 0 : init.body?.byteLength ?? 0 }
    steps.push(step)
    const fate = line(step, steps.filter(item => item.kind === step.kind).length)
    if (fate === 'cut') throw cut()
    let answer: Response
    const file = files.get(name)
    if (step.kind === 'get') answer = file?.final ? new Response(body(name), { status: 200 }) : new Response('', { status: 404 })
    else if (step.kind === 'start') { files.set(name, { head: JSON.parse(init.body as string) as Record<string, unknown>, bytes: Buffer.alloc(0), final: false }); answer = new Response('', { status: 200, headers: { 'X-Goog-Upload-URL': `https://firebasestorage.googleapis.com/v0/b/${storageBucket}/o?name=${encodeURIComponent(name)}&upload_id=u1`, 'X-Goog-Upload-Status': 'active' } }) }
    else if (step.kind === 'query') answer = new Response('', { status: 200, headers: { 'X-Goog-Upload-Status': file!.final ? 'final' : 'active', 'X-Goog-Upload-Size-Received': String(file!.bytes.length) } })
    else { assert.equal(step.offset, file!.bytes.length, 'from where the server has it'); file!.bytes = Buffer.concat([file!.bytes, Buffer.from(init.body as Uint8Array)]); file!.final = command!.includes('finalize')
      answer = new Response(file!.final ? body(name) : '', { status: 200, headers: { 'X-Goog-Upload-Status': file!.final ? 'final' : 'active' } }) }
    if (fate === 'lost') throw cut()
    return answer
  }) as typeof fetch
  return { files, steps }
}
const jpeg = (size = 0): Uint8Array => new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x02, 0x00, 0x02, 0x00, 0x01, 0x01, 0x11, 0x00, 0xff, 0xda, 0x00, 0x02]), Buffer.alloc(size + 4), Buffer.from([0xff, 0xd9])]))
const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }) } as never
const schema = (table: string): string => new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\([\\s\\S]+?\\);`).exec(readFileSync('src/main/storage/delivery-worker.ts', 'utf8'))![0]
const photoId = '10000000-0000-4000-8000-000000000000', chat = '0f4c1f7e-3c2b-4e6a-9c1d-2b7a4f8e9d10', uid = 'me1'
const base = { name: `projects/talky-a38c3/databases/(default)/documents/chats/${chat}`, fields: { name: { stringValue: 'A' } }, updateTime: { seconds: '1', nanos: 1 } }

// Each of the three, holding one picked photo. `ready` is the account's connection.
async function profile(ready: () => void) {
  const db = new Database(':memory:'); db.exec(schema('profile_photo_upload')); db.exec(schema('profile_photo_history'))
  const upload = new ProfilePhotoUpload(uid, auth, async (command, validate) => { validate?.(); return executeProfileUpload(db, uid, command) }, { validate: ready, changed: () => {}, completed: () => {}, apply: async () => {} })
  await upload.load(); await upload.queue(photoId, jpeg(), '1:1')
  return { pause: () => upload.pause(), send: () => upload.action({ id: photoId, action: 'upload', version: '1:1' } as never), stage: () => upload.snapshot.status, message: () => upload.snapshot.message }
}
async function group(ready: () => void) {
  const db = new Database(':memory:'); db.exec(schema('group_photo_uploads'))
  executeGroupPhotoUpload(db, { kind: 'group-photo-upload-create', request: { id: photoId, chatId: chat, version: '1:1', title: 'A' }, bytes: jpeg() })
  const upload = new GroupPhotoUpload(uid, auth, ready, () => { ready(); return base as never }, async (command, validate) => { validate?.(); return executeGroupPhotoUpload(db, command) }, () => {})
  await upload.refresh()
  return { pause: () => upload.pause(), send: () => upload.action({ id: photoId, stage: 'upload', action: 'upload' } as never), stage: () => (db.prepare('SELECT stage FROM group_photo_uploads').get() as { stage: string }).stage, message: () => upload.snapshot.message }
}
async function channel(ready: () => void) {
  const db = new Database(':memory:'); db.exec(schema('channel_photo_uploads'))
  executeChannelPhotoUpload(db, { kind: 'channel-photo-upload-create', request: { id: photoId, channelId: 'ch1', version: '1:1', title: 'A', kind: 'avatar' } as never, bytes: jpeg() })
  const upload = new ChannelPhotoUpload(uid, auth, ready, () => { ready(); return base as never }, async (command, validate) => { validate?.(); return executeChannelPhotoUpload(db, command) }, () => {})
  await upload.refresh()
  return { pause: () => upload.pause(), send: () => upload.action({ id: photoId, stage: 'upload', action: 'upload' } as never), stage: () => (db.prepare('SELECT stage FROM channel_photo_uploads').get() as { stage: string }).stage, message: () => upload.snapshot.message }
}
for (const [name, make] of [['profile', profile], ['group', group], ['channel', channel]] as const) {
  test(`${name} photo: cut while it starts and its last answer lost — it goes on by itself, and is there once`, async () => {
    const server = storage((step, nth) => step.kind === 'start' && nth === 1 ? 'cut' : step.kind === 'bytes' && nth === 1 ? 'lost' : 'ok')
    const photo = await make(() => {})
    await photo.send()
    assert.equal(photo.stage(), 'ready'); assert.equal(server.files.size, 1); assert.equal(server.steps.filter(step => step.kind === 'bytes').length, 1, 'what the server has is not sent again')
  })
  test(`${name} photo: the message line going and coming back (and another chat opened) does not lose it`, async () => {
    let up = true, photo: Awaited<ReturnType<typeof make>>
    storage((step, nth) => { if (step.kind === 'start' && nth === 1) { up = false; photo.pause(); setTimeout(() => { up = true }, 700); return 'cut' } return 'ok' })
    photo = await make(() => { if (!up) throw new Error('offline') })
    await photo.send(); assert.equal(photo.stage(), 'ready')
  })
  test(`${name} photo: refused by the server it fails at once`, async () => {
    const server = storage(() => 'ok'), real = globalThis.fetch
    globalThis.fetch = (async (url: string, init: { method: string }) => init.method === 'POST' ? new Response('', { status: 403 }) : real(url, init as never)) as typeof fetch
    const photo = await make(() => {}), began = Date.now()
    await assert.rejects(photo.send(), name === 'profile' ? /사진을 올리지 못했어요\. 잠시 후/ : /권한/); assert.ok(Date.now() - began < 800); assert.equal(photo.stage(), 'upload'); assert.equal(server.files.size, 0)
  })
}
// Words of the app's own, as main gives them (#476: nothing else is shown).
const stopped = '사진 업로드가 중단되었습니다. 연결을 확인한 뒤 다시 시도해 주세요.'
test('no words name a button that is not there', () => {
  for (const file of ['src/main/accounts/profile-photo-upload.ts', 'src/main/accounts/group-photo-upload.ts', 'src/main/accounts/channel-photo-upload.ts', 'src/main/network/profile-photo-upload-api.ts', 'src/main/network/group-photo-upload-api.ts',
    'src/main/network/channel-photo-upload-api.ts', 'src/shared/i18n/en.json']) assert.doesNotMatch(readFileSync(file, 'utf8'), /업로드 계속을/, file)
})
test('a story photo: a cut in the middle goes on from the server\'s place', async () => {
  const bytes = jpeg(700 * 1024), md5 = createHash('md5').update(bytes).digest('base64')
  const server = storage((step, nth) => (step.kind === 'bytes' && nth === 2) || (step.kind === 'query' && nth === 2) ? 'cut' : step.kind === 'start' && nth === 1 ? 'cut' : 'ok')
  const intent = { id: photoId, ownerId: uid, fullBytes: bytes.length, fullMD5: md5 } as never, sessions: string[] = []
  const receipt = await uploadStoryPhoto(auth, { intent, part: 'full', transfer: { state: 'pending', session: null, receipt: null }, bytes }, new AbortController().signal, async session => { sessions.push(session) }, () => {}, () => {})
  assert.deepEqual(receipt, { generation: '1', metageneration: '1' }); assert.equal(sessions.length, 1, 'the one session goes on')
  assert.equal(server.files.get(storyPhotoPath(uid, photoId, 'full'))!.bytes.length, bytes.length)
})
test('an inquiry room\'s file goes on from where the server has it, not from the start', async () => {
  const bytes = jpeg(700 * 1024), id = '10000000-0000-4000-8000-00000000000A'
  const file = { inquiryId: 'ch1_me1', messageId: id, bytes, extension: 'jpg' as const, noun: '사진', sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('base64') }
  const server = storage((step, nth) => step.kind === 'bytes' && nth === 2 ? 'cut' : 'ok'), place = { session: '' }
  await assert.rejects((uploadInquiryAttachment as (...args: unknown[]) => Promise<string>)(auth, uid, file, new AbortController().signal, () => {}, () => {}, place))
  await (uploadInquiryAttachment as (...args: unknown[]) => Promise<string>)(auth, uid, file, new AbortController().signal, () => {}, () => {}, place)
  assert.equal(server.steps.filter(step => step.kind === 'start').length, 1); assert.equal(server.steps.filter(step => step.kind === 'bytes' && step.offset === 0).length, 1)
})
test('a chat\'s photo up to 8 MB goes in one request; once that was cut, in small ones, so a slow line gets through', async () => {
  const bytes = Buffer.from(jpeg(1500 * 1024)), upload = { id: 'up1', name: 'p.jpg', kind: 'image', size: bytes.length, chatId: 'c1', contentType: 'image/jpeg', path: `chat_media/c1/${uid}/up1.jpg`,
    sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('base64'), session: null as string | null }
  const server = storage((step, nth) => step.kind === 'bytes' && nth === 1 ? 'cut' : 'ok')
  const send = () => uploadAttachment(auth, uid, upload as never, bytes, async session => { upload.session = session }, () => {}, new AbortController().signal)
  await assert.rejects(send()); await send()
  const sizes = server.steps.filter(step => step.kind === 'bytes').map(step => step.size)
  assert.equal(sizes[0], bytes.length); assert.ok(sizes.slice(1).every(size => size <= 512 * 1024), String(sizes)); assert.equal(server.files.get(upload.path)!.bytes.length, bytes.length)
})
// Review 12-21 03:4x ④: one that did not get there after all keeps the picked photo, and asks whether to try it again.
test('a picked photo that did not get there is kept for «다시 시도»: the same one goes on; left, it is put away', async () => {
  const { tryKept } = await import('../../src/renderer/src/app/photo-again').catch(() => ({})) as { tryKept(work: () => Promise<void>, kept: () => Promise<boolean>, ask: (message: string) => Promise<boolean>, leave: () => Promise<void>): Promise<boolean> }
  const steps: string[] = [], asked: string[] = []
  let failures = 2
  const work = async (): Promise<void> => { steps.push('work'); if (failures-- > 0) throw new Error(stopped) }
  assert.equal(await tryKept(work, async () => true, async message => { asked.push(message); return true }, async () => { steps.push('leave') }), true)
  assert.deepEqual(steps, ['work', 'work', 'work']); assert.deepEqual(asked, [stopped, stopped])
  failures = 1; steps.length = 0
  assert.equal(await tryKept(work, async () => true, async () => false, async () => { steps.push('leave') }), false); assert.deepEqual(steps, ['work', 'leave'])
  // What may have been put on already, or is there no more, is not tried again: its words are said.
  failures = 1; steps.length = 0
  await assert.rejects(tryKept(work, async () => false, async () => { throw new Error('asked') }, async () => { steps.push('leave') }), new RegExp(stopped)); assert.deepEqual(steps, ['work'])
  const photos = readFileSync('src/renderer/src/app/photos.ts', 'utf8')
  assert.equal(photos.match(/await tryKept\(/g)?.length, 2, 'the profile, and the group and the channel'); assert.match(photos, /confirm: tr\('다시 시도'\)/)
})
test('no new try begins after a minute from the start (iOS 50); one that is moving goes on', async () => {
  const { UploadCut, UploadLine } = await import('../../src/main/network/upload-again'), line = new UploadLine(60)
  let tries = 0
  const alive = setTimeout(() => {}, 5000) // the timeouts' own timers do not hold the process
  await assert.rejects(line.run(AbortSignal.timeout(1500), () => {}, async () => { tries++; throw new TypeError('fetch failed') })); assert.equal(tries, 1, 'the next would begin after a second')
  await assert.rejects(new UploadLine(60).run(AbortSignal.timeout(1500), () => { throw new Error('offline') }, async () => 1), UploadCut, 'the account never came back')
  assert.equal(await new UploadLine(20).run(AbortSignal.timeout(1500), () => {}, () => new Promise(done => setTimeout(() => done(7), 80))), 7); clearTimeout(alive)
})
