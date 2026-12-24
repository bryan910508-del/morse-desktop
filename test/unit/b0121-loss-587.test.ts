import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { InquirySends } from '../../src/main/accounts/inquiry-sends'
import { MediaCache, registerMediaCache } from '../../src/main/accounts/media-cache'
import { storageBucket } from '../../src/main/media/media-document'
import { OpenedFiles } from '../../src/main/media/opened-files'
import { MessageActions } from '../../src/main/messaging/message-actions'
import { ReadSync } from '../../src/main/messaging/read-sync'
import { uploadAttachment, UploadFailure } from '../../src/main/network/media-upload-api'
import * as appLock from '../../src/main/platform/app-lock'
import { LocalDataKey } from '../../src/main/platform/local-data-key'
import { DeliveryCommandFailure } from '../../src/main/storage/delivery-client'
import { executeInquirySend, type InquirySendCommand } from '../../src/main/storage/inquiry-send-table'
import { MediaCacheStore, type MediaCacheCommand } from '../../src/main/storage/media-cache-table'
import type { UploadDescriptor } from '../../src/main/storage/upload-protocol'

// The review's loss sweep of 12-23 (reports/review/2026-12-23-loss-sweep.md), Desktop's low ones, backlog #587: desktop3 · 6 · 7 · 8 · 9.
const wait = (milliseconds: number) => new Promise(resolve => setTimeout(resolve, milliseconds))
const until = async (check: () => boolean, milliseconds = 4000) => { const end = Date.now() + milliseconds; while (!check() && Date.now() < end) await wait(10); return check() }
const source = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

// desktop6
test('#587 an attachment whose upload place has ended on the server goes up again from its start, at a new place', async () => {
  const uid = 'me1', bytes = Buffer.from('a voice message')
  const upload = { id: 'up1', name: 'v.m4a', kind: 'voice', size: bytes.length, chatId: 'c1', contentType: 'audio/mp4', path: `chat_media/c1/${uid}/up1.m4a`,
    sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('base64'), session: null } as unknown as UploadDescriptor
  const place = (id: string) => `https://firebasestorage.googleapis.com/v0/b/${storageBucket}/o?name=${encodeURIComponent(upload.path)}&upload_id=${id}`
  const object = JSON.stringify({ bucket: storageBucket, name: upload.path, size: String(upload.size), contentType: upload.contentType, md5Hash: upload.md5, generation: '1',
    metadata: { ownerUid: uid, morseUploadId: upload.id, morseSourceSHA256: upload.sha256 }, downloadTokens: 'tok1' })
  const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }) }
  for (const ended of [404, 410]) {
    const seen: string[] = [], saved: string[] = []
    globalThis.fetch = (async (url: string, init: { method: string; headers: Record<string, string> }) => {
      const command = init.headers?.['X-Goog-Upload-Command']
      if (url.includes('prepareMorseChatMedia')) { seen.push('prepare'); return new Response(JSON.stringify({ result: { ok: true, chatId: 'c1' } }), { status: 200 }) }
      if (init.method === 'GET') { seen.push('get'); return new Response('', { status: 404 }) }
      if (command === 'start') { seen.push('start'); return new Response('', { status: 200, headers: { 'X-Goog-Upload-URL': place('new'), 'X-Goog-Upload-Status': 'active' } }) }
      if (command === 'query') { seen.push(`query ${new URL(url).searchParams.get('upload_id')}`); return new Response('', { status: ended }) }
      seen.push(`bytes ${new URL(url).searchParams.get('upload_id')} ${init.headers['X-Goog-Upload-Offset']}`)
      return new Response(object, { status: 200, headers: { 'X-Goog-Upload-Status': 'final' } })
    }) as typeof fetch
    const url = await uploadAttachment(auth as never, uid, { ...upload, session: place('old') } as never, bytes, async session => { saved.push(new URL(session).searchParams.get('upload_id')!) }, () => {}, new AbortController().signal, false)
    assert.match(url, /token=tok1$/)
    assert.deepEqual(seen.filter(step => !['prepare', 'get'].includes(step)), ['query old', 'start', 'bytes new 0'])
    assert.deepEqual(saved, ['new'], 'the new place is kept before any byte')
  }
  // One that ends again at once is told as before: no going round.
  let starts = 0
  globalThis.fetch = (async (url: string, init: { method: string; headers: Record<string, string> }) => {
    if (url.includes('prepareMorseChatMedia')) return new Response(JSON.stringify({ result: { ok: true, chatId: 'c1' } }), { status: 200 })
    if (init.headers?.['X-Goog-Upload-Command'] === 'start') { starts++; return new Response('', { status: 200, headers: { 'X-Goog-Upload-URL': place('new'), 'X-Goog-Upload-Status': 'active' } }) }
    return new Response('', { status: 404 })
  }) as typeof fetch
  await assert.rejects(uploadAttachment(auth as never, uid, { ...upload, session: place('old') } as never, bytes, async () => {}, () => {}, new AbortController().signal, false),
    (error: unknown) => error instanceof UploadFailure && error.reason === 'upload-expired')
  assert.equal(starts, 1)
})

// desktop8
const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 60000 }) }
test('#587 one failed local write does not stop the messages to an inquiry room; a store that is gone does, and says so', async () => {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE inquiry_sends (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, inquiry_id TEXT NOT NULL, digest TEXT NOT NULL,
    payload TEXT NOT NULL, media BLOB, media_url TEXT, state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);`)
  let failures = 0, sent = 0, usable = true
  const sends = new InquirySends('sub1', auth, () => {}, async <T>(command: InquirySendCommand) => {
    if (failures > 0 && command.kind !== 'inquiry-send-enqueue') { failures--; throw new DeliveryCommandFailure('storage') }
    return executeInquirySend(db, command) as T
  }, () => {}, { send: async () => { sent++; return { ok: true } }, upload: async () => '' })
  ;(sends as unknown as { usable: () => boolean }).usable = () => usable
  const text = (id: string) => ({ id, inquiryId: 'ch1_sub1', message: { senderType: 'subscriber', type: 'text', text: '안녕' }, preview: { kind: 'text' as const, text: '안녕' } })
  await sends.load()
  failures = 1
  await sends.enqueue(text(randomUUID().toUpperCase())).catch(() => {})
  assert.ok(await until(() => sent > 0), 'it goes a little later, with no restart')
  usable = false; failures = 1
  const held = randomUUID().toUpperCase()
  await sends.enqueue(text(held)).catch(() => {})
  await wait(30)
  assert.notEqual(sends.items().find(item => item.id === held)?.reason ?? '앱을', '', 'a row that cannot go says why')
  await sends.close()
})
test('#587 one failed local write does not stop read marks, nor reactions, edits and deletes', async () => {
  const chatId = 'chat1', me = 'me'
  const dialog = { summary: { id: chatId, kind: 'direct', participantUids: [me, 'peer'], unreadCount: 1, readPositions: {} }, cutoff: null, participantNames: {}, accountUid: me }
  let fail = 1, marked = 0, pending = false
  const sync = new ReadSync(me, { signal: auth.signal, sender: { ready: true, markRead: async () => { marked++; return { cursor: { at: 10000, id: 'm1' } } } } } as never, (async (command: { kind: string }) => {
    if (command.kind === 'read-enqueue') { pending = true; return null }
    if (command.kind === 'read-list') { if (fail-- > 0) throw new DeliveryCommandFailure('timeout'); return pending ? [{ chatId, pending, observed: { seconds: 10, nanoseconds: 0, id: 'm1' }, reason: '' }] : [] }
    if (command.kind === 'read-confirm') pending = false
    return null
  }) as never, () => ({ ready: true, foreground: true, dialogs: new Map([[chatId, dialog]]) }) as never, () => {})
  ;(sync as unknown as { usable: () => boolean }).usable = () => true
  await sync.observe(chatId, { seconds: 10, nanoseconds: 0, id: 'm1' })
  assert.ok(await until(() => marked > 0), 'the read goes')
  assert.notEqual(sync.state(chatId).state, 'error')
  await sync.close()

  let lists = 0, broken = 1
  const actions = new MessageActions(me, { ...auth, sender: { ready: true } } as never, (async (command: { kind: string }) => {
    if (command.kind === 'action-prune' && broken-- > 0) throw new DeliveryCommandFailure('storage')
    if (command.kind === 'action-list') { lists++; return [] }
    return null
  }) as never, () => ({ ready: true, reader: {}, dialogs: new Map([[chatId, dialog]]) }) as never, () => {})
  ;(actions as unknown as { usable: () => boolean }).usable = () => true
  actions.resume()
  assert.ok(await until(() => lists > 0), 'the queue goes on')
  assert.equal((await actions.snapshot(chatId)).message, '')
  await actions.close()
  const session = source('src/main/accounts/session.ts')
  assert.match(session, /this\.reads\.usable = this\.actions\.usable = this\.inquirySends\.usable = \(\) => this\.delivery\.storageUsable/)
})

// desktop9
test('#587 a passcode change cut between its two files still opens with one of the two passcodes', async () => {
  const both = appLock as unknown as { unlockBoth(lock: appLock.AppLock, key: LocalDataKey, passcode: string): Promise<string>; changeBoth(lock: appLock.AppLock, key: LocalDataKey, passcode: string): Promise<string> }
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  const directory = await mkdtemp(join(tmpdir(), 'morse-passcode-'))
  const started = async () => { const lock = new appLock.AppLock(directory), key = new LocalDataKey(directory); await lock.load(); await key.load(); return { lock, key } }
  try {
    const first = await started()
    await first.lock.create('1111', false); await first.key.protect('1111')
    const data = first.key.hex()
    // The key's file could not be written: the change says so, and the old passcode still holds.
    const protect = first.key.protect.bind(first.key)
    first.key.protect = async () => { throw new Error('no space') }
    await assert.rejects(both.changeBoth(first.lock, first.key, '2222'))
    const again = await started()
    assert.equal(await both.unlockBoth(again.lock, again.key, '2222'), 'wrong')
    assert.equal(await both.unlockBoth(again.lock, again.key, '1111'), 'correct')
    assert.equal(again.key.hex(), data)
    // The app died in between: the lock has the new one, the data the old one.
    first.key.protect = protect
    await first.lock.change('2222')
    const cut = await started()
    assert.equal(await both.unlockBoth(cut.lock, cut.key, '2222'), 'sealed', 'the new one does not open the data, and the app stays locked')
    assert.equal(cut.lock.locked, true)
    assert.equal(await both.unlockBoth(cut.lock, cut.key, '1111'), 'correct')
    assert.equal(cut.key.hex(), data); assert.equal(cut.lock.locked, false)
    // And from then on the lock says the same.
    const settled = await started()
    assert.equal(await settled.lock.unlock('1111'), 'correct')
    // The same new passcode given again after an error finishes the change.
    await settled.key.unlock('1111'); await settled.lock.change('3333')
    assert.equal(await both.changeBoth(settled.lock, settled.key, '3333'), 'same')
    const last = await started()
    assert.equal(await both.unlockBoth(last.lock, last.key, '3333'), 'correct'); assert.equal(last.key.hex(), data)
  } finally { Object.defineProperty(process, 'platform', platform); await rm(directory, { recursive: true, force: true }) }
})

// desktop3
test('#587 a file opened from a chat and changed is put in the downloads folder before its place is cleared', async () => {
  const root = await mkdtemp(join(tmpdir(), 'morse-opened-kept-')), store = new MediaCacheStore(join(root, 'media.sqlite'), randomBytes(32).toString('hex'))
  const cache = new MediaCache(async command => store.execute(command as MediaCacheCommand) as never), credentials = { signal: new AbortController().signal, authorize: async () => { throw new Error('no network') } }
  registerMediaCache(credentials as never, cache)
  const downloads = join(root, 'Downloads', 'Morse'), opened: string[] = []
  const resource = (index: number, name: string) => ({ path: `chat_files/c1/f${index}`, summary: { index: 0, kind: 'file', name, available: true, blind: false } })
  const names = ['계약서.docx', '그대로.pdf', '계약서.docx']
  for (const index of names.keys()) cache.write(`chat_files/c1/f${index}`, Buffer.from(`original ${index}`))
  await wait(50)
  const files = new OpenedFiles(credentials as never, ((_chat: string, request: { messageId: string }) => resource(Number(request.messageId), names[Number(request.messageId)]!)) as never, join(root, 'account', 'opened-files'), () => {},
    { open: async (path: string) => { opened.push(path); return '' }, show: () => {}, confirm: async () => true, keepIn: () => downloads } as never)
  try {
    const open = (index: number) => files.open('c1', { requestId: 'r', messageId: String(index), version: '1:0', index: 0 })
    for (const index of names.keys()) await open(index)
    await writeFile(opened[0]!, 'changed 0'); await writeFile(opened[2]!, 'changed 2, longer')
    // Saved under another name beside it, and what an office program leaves while a file is open.
    await writeFile(join(opened[1]!, '..', '그대로 (고침).pdf'), 'a copy'); await writeFile(join(opened[1]!, '..', '~$그대로.pdf'), 'lock')
    assert.equal(await files.clear() as unknown, 3)
    assert.deepEqual((await readdir(downloads)).map(name => name.normalize('NFC')).sort(), ['계약서 (2).docx', '계약서.docx', '그대로 (고침).pdf'].sort())
    assert.deepEqual(new Set([await readFile(join(downloads, '계약서.docx'), 'utf8'), await readFile(join(downloads, '계약서 (2).docx'), 'utf8')]), new Set(['changed 0', 'changed 2, longer']))
    await assert.rejects(stat(join(root, 'account', 'opened-files')), 'the rest is gone')
    // Nowhere to put it: it stays, and the rest goes.
    await open(0); await open(1); await writeFile(opened.at(-2)!, 'changed again')
    await rm(downloads, { recursive: true, force: true }); await mkdir(join(downloads, '..'), { recursive: true }); await writeFile(downloads, 'a file in the way')
    await files.close(true)
    assert.equal(await readFile(opened.at(-2)!, 'utf8'), 'changed again')
    await assert.rejects(stat(opened.at(-1)!))
  } finally { store.close(); await rm(root, { recursive: true, force: true }) }
  assert.match(source('src/main/index.ts'), /keepIn: \(\) => join\(app\.getPath\('downloads'\), 'Morse'\)/)
  assert.match(source('src/renderer/src/settings/settings-box.tsx'), /고친 파일 \{0\}개는 다운로드 폴더의 Morse 로 옮겼어요/)
})

// desktop7
test('#587 a video message whose send is refused stays, to be sent again or thrown away', () => {
  const recorder = source('src/renderer/src/history/round-video-record.tsx')
  assert.match(recorder, /setPhase\('kept'\)/)
  assert.match(recorder, /kept\.current = \{ bytes, seconds \}/)
  assert.doesNotMatch(recorder, /finally \{ bytes\.fill\(0\); if \(alive\.current\) closeRef\.current\(\) \}/)
  assert.match(source('src/main/index.ts'), /if \(!voiceCaptures\.completed\(capture\)\) \{\n[^\n]*\n\s+voiceCaptures\.complete\(capture\)/, 'the recording is ended once, however often it is sent')
})
