import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { uploadAttachment } from '../../src/main/network/media-upload-api'
import { storageBucket } from '../../src/main/media/media-document'
import * as uploads from '../../src/main/storage/upload-table'
import type { UploadDescriptor } from '../../src/main/storage/upload-protocol'

// Review 11-30 21:0x E (#10, contracts/chat-media-token.md §3 app step, 2-18): a chat attachment this device sends is
// named by its gs:// address, read by participants through Storage with their sign-in (storage.rules isChatParticipant),
// not by a download token anyone holding the link can read. Telegram has no portable file link at all: a file is fetched
// by a signed-in session (upload.getFile, MultipartFetch.swift:400). Reading was already by path (download-media.ts).
// 정함(권장): the gs:// address is written while forward_media_share is on — the switch B585 turns on once the versions
// that read a chat message's gs:// address have spread — and the token link as before while it is off or unread.
const uid = 'me1'
const bytes = Buffer.from('a small picture')
const upload: UploadDescriptor = { id: 'up1', name: 'p.jpg', kind: 'image', size: bytes.length, chatId: 'c1', contentType: 'image/jpeg',
  path: 'chat_media/c1/up1.jpg', sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('base64'), session: null } as UploadDescriptor
const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }) }
const object = (token: string | null, extra: Record<string, unknown> = {}) => ({ bucket: storageBucket, name: upload.path, size: String(upload.size), contentType: upload.contentType, md5Hash: upload.md5,
  generation: '1', metadata: { ownerUid: uid, morseUploadId: upload.id, morseSourceSHA256: upload.sha256 }, ...(token ? { downloadTokens: token } : {}), ...extra })
const sessionUrl = `https://firebasestorage.googleapis.com/v0/b/${storageBucket}/o?name=${encodeURIComponent(upload.path)}&upload_id=u1`
function server(finalBody: object) {
  const seen: string[] = []
  globalThis.fetch = (async (url: string, init: { method: string; headers: Record<string, string> }) => {
    const command = init.headers?.['X-Goog-Upload-Command']
    if (url.includes('prepareMorseChatMedia')) { seen.push('prepare'); return new Response(JSON.stringify({ result: { ok: true, chatId: 'c1' } }), { status: 200 }) }
    if (init.method === 'GET') { seen.push('get'); return new Response('', { status: 404 }) }
    if (command === 'start') { seen.push('start'); return new Response('', { status: 200, headers: { 'X-Goog-Upload-URL': sessionUrl, 'X-Goog-Upload-Status': 'active' } }) }
    if (command === 'upload, finalize') { seen.push('bytes'); return new Response(JSON.stringify(finalBody), { status: 200, headers: { 'X-Goog-Upload-Status': 'final' } }) }
    seen.push(`?${init.method} ${command}`); return new Response('', { status: 500 })
  }) as typeof fetch
  return seen
}
type Upload = (...args: unknown[]) => Promise<string>
const gs = `gs://${storageBucket}/${upload.path}`

test('E-1 with the switch on, the sent object is named by its gs:// address, its token not needed', async () => {
  const seen = server(object(null))
  const got = await (uploadAttachment as unknown as Upload)(auth, uid, upload, bytes, async () => {}, () => {}, new AbortController().signal, false, undefined, 'gs')
  assert.equal(got, gs)
  assert.deepEqual(seen, ['prepare', 'start', 'bytes'])
  // The same integrity checks hold: another object's answer is refused.
  server(object(null, { md5Hash: 'other' }))
  await assert.rejects((uploadAttachment as unknown as Upload)(auth, uid, upload, bytes, async () => {}, () => {}, new AbortController().signal, false, undefined, 'gs'))
})

test('E-2 the stored reference may be its own gs:// address, and no other', () => {
  const check = (uploads as unknown as { validateUploadReference?(raw: string, upload: UploadDescriptor): void }).validateUploadReference
  assert.equal(typeof check, 'function', 'validateUploadReference')
  assert.doesNotThrow(() => check!(gs, upload))
  assert.doesNotThrow(() => check!(`https://firebasestorage.googleapis.com/v0/b/${storageBucket}/o/${encodeURIComponent(upload.path)}?alt=media&token=t1`, upload))
  for (const other of [`gs://${storageBucket}/chat_media/c2/up1.jpg`, `gs://other-bucket/${upload.path}`, `${gs}?x=1`, `gs://${storageBucket}/${upload.path}/..`])
    assert.throws(() => check!(other, upload), other)
})

test('E-3 the outbox asks the address once per send, from forward_media_share for everyone', () => {
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  assert.match(outbox, /const address = await this\.chatMediaAddress\(signal\)/)
  assert.match(outbox, /timer = setTimeout\(\(\) => resolve\('token'\), 3000\)/)
  assert.match(outbox, /signal, Boolean\(part\.url\), this\.directCreation\(intent\.chatId, intent\.wire\), address\)/)
  assert.match(readFileSync('src/main/accounts/session.ts', 'utf8'), /newChatAutoDelete, async \(\) => await this\.chatMediaSwitch\(\) \? 'gs' : 'token'[,)]/)
  assert.match(readFileSync('src/main/accounts/forward-media-share.ts', 'utf8'), /return switchReader\(auth, uid, (?:'forward_media_share', true|'chat_media_gs_send')\)/)
})
