import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import * as api from '../../src/main/network/media-upload-api'
import { storageBucket } from '../../src/main/media/media-document'
import type { UploadDescriptor } from '../../src/main/storage/upload-protocol'

// The user's own log (0.241.63, upload-timing): of 3.1–5.8 s a photo took to go up, 0.5–3.5 s was the server's check of the room, with nothing going up
// meanwhile, and an album asked it again for every photo. tdesktop puts the file up at once and is told of a refusal at the send
// (apiwrap.cpp sendUploadedPhoto → sendMedia); the iPhone sends the file beside the check once its chat list has the room
// (MorseChatMediaPreparation.swift mayOverlapUpload). The message still goes only after the check says yes.
const uid = 'me1', bytes = Buffer.from('a small picture')
const upload = { id: 'up1', name: 'p.jpg', kind: 'image', size: bytes.length, chatId: 'c1', contentType: 'image/jpeg', path: `chat_media/c1/${uid}/up1.jpg`,
  sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('base64'), session: null } as UploadDescriptor
const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }) }
const place = `https://firebasestorage.googleapis.com/v0/b/${storageBucket}/o?name=${encodeURIComponent(upload.path)}&upload_id=u1`
const object = { bucket: storageBucket, name: upload.path, size: String(upload.size), contentType: upload.contentType, md5Hash: upload.md5, generation: '1',
  metadata: { ownerUid: uid, morseUploadId: upload.id, morseSourceSHA256: upload.sha256 }, downloadTokens: 'tok' }
const was = globalThis.fetch
afterEach(() => { globalThis.fetch = was })
// The check answers when it is told to; Storage at once, refusing its first `refuse` starts.
function server({ refuse = 0, hold = false } = {}) {
  const seen: string[] = []; let answer: (response: Response) => void = () => {}, starts = 0
  const checked = new Promise<Response>(resolve => { answer = resolve })
  globalThis.fetch = (async (url: string, init: { method: string; headers: Record<string, string>; signal: AbortSignal }) => {
    if (String(url).includes('prepareMorseChatMedia')) { seen.push('check'); return (await checked).clone() }
    const command = init.headers['X-Goog-Upload-Command']
    if (command === 'start') {
      if (starts++ < refuse) { seen.push('no'); return new Response('', { status: 403 }) }
      seen.push('start'); return new Response('', { status: 200, headers: { 'X-Goog-Upload-URL': place, 'X-Goog-Upload-Status': 'active' } })
    }
    seen.push('bytes')
    if (hold) return new Promise<Response>((_, reject) => init.signal.addEventListener('abort', () => { seen.push('stopped'); reject(init.signal.reason) }, { once: true }))
    return new Response(JSON.stringify(object), { status: 200, headers: { 'X-Goog-Upload-Status': 'final' } })
  }) as unknown as typeof fetch
  return { seen, yes: () => answer(new Response(JSON.stringify({ result: { ok: true, chatId: 'c1' } }), { status: 200 })),
    no: (reason: string) => answer(new Response(JSON.stringify({ error: { status: 'PERMISSION_DENIED', message: 'no', details: { reason } } }), { status: 403 })) }
}
const turns = async (): Promise<void> => { for (let i = 0; i < 40; i++) await new Promise(resolve => setImmediate(resolve)) }
const check = (beside: boolean) => ({ ready: api.prepareChatMedia(auth as never, uid, 'c1', auth.signal), beside })
function send(room: { ready: Promise<void>; beside: boolean }, address: 'token' | Promise<'gs' | 'token'> = 'token') {
  const end = { url: '', reason: '' }
  const done = api.uploadAttachment(auth as never, uid, upload, bytes, async () => {}, () => {}, auth.signal, false, address, room)
    .then(url => { end.url = url }, (error: api.UploadFailure) => { end.reason = error.reason ?? String(error) })
  return { end, done }
}

test('a room the chat list has: the photo goes up while the server checks the room, and is done only when it said yes', async () => {
  const at = server(), { end, done } = send(check(true))
  await turns(); assert.deepEqual(at.seen, ['check', 'start', 'bytes']); assert.deepEqual(end, { url: '', reason: '' }, 'up, but not to be sent yet')
  at.yes(); await done; assert.match(end.url, /token=tok$/)
})
test('a room not made yet: nothing goes up before the check has made it', async () => {
  const at = server(), { end, done } = send(check(false))
  await turns(); assert.deepEqual(at.seen, ['check'])
  at.yes(); await done; assert.deepEqual(at.seen, ['check', 'start', 'bytes']); assert.match(end.url, /token=tok$/)
})
test('the check says no: what goes up stops, and the message says the check\'s reason', async () => {
  const at = server({ hold: true }), { end, done } = send(check(true))
  await turns(); at.no('NOT_PARTICIPANT'); await done
  assert.deepEqual(at.seen, ['check', 'start', 'bytes', 'stopped']); assert.deepEqual(end, { url: '', reason: 'NOT_PARTICIPANT' })
})
test('Storage does not know the room yet: the photo waits for the check and goes again; a check that says no gives its reason', async () => {
  for (const yes of [true, false]) {
    const at = server({ refuse: 1 }), { end, done } = send(check(true))
    await turns(); assert.deepEqual(at.seen, ['check', 'no'])
    if (yes) at.yes(); else at.no('POSTING_RESTRICTED'); await done
    assert.deepEqual(at.seen, yes ? ['check', 'no', 'start', 'bytes'] : ['check', 'no'])
    if (yes) assert.match(end.url, /token=tok$/); else assert.equal(end.reason, 'POSTING_RESTRICTED')
  }
})
// The name's switch (chat_media_gs_send) is read on a connection of its own once a minute, and was waited for before the first byte — up to 3 s, in no log.
test('how the object is to be named is needed only at the end: the photo goes up while that is read', async () => {
  let say: (address: 'gs' | 'token') => void = () => {}; const at = server(), { end, done } = send(check(true), new Promise(resolve => { say = resolve }))
  at.yes(); await turns(); assert.deepEqual(at.seen, ['check', 'start', 'bytes']); assert.equal(end.url, ''); say('gs'); await done
  assert.equal(end.url, `gs://${storageBucket}/${upload.path}`)
  assert.match(readFileSync('src/main/messaging/outbox.ts', 'utf8'), /\n      const address = this\.chatMediaAddress\(signal\)\n/)
})
test('the photos of an album ask once; the queue sends beside only for a room its list has, and asks nothing for one it may not send to', async () => {
  const at = server(), room = check(true), first = send(room), second = send(room)
  at.yes(); await Promise.all([first.done, second.done]); assert.equal(at.seen.filter(step => step === 'check').length, 1); assert.match(second.end.url, /token=tok$/)
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8'), run = outbox.slice(outbox.indexOf('  private async upload(intent: StoredIntent'), outbox.indexOf('  private async settleDoubt('))
  assert.match(run, /if \(!this\.active\(signal\) \|\| !this\.eligible\(intent\.chatId\)\) return\n\s*const create = this\.directCreation\(intent\.chatId, intent\.wire\)/)
  assert.match(run, /\{ ready: prepareChatMedia\(this\.auth, this\.uid, intent\.chatId, signal, create\), beside: !create \}/)
  assert.ok(run.indexOf('prepareChatMedia(') < run.indexOf('for (const part of intent.parts)'), 'once for the whole send')
})
