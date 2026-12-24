import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { resumableIntent, waitingUpload } from '../../src/main/messaging/outbox'
import { uploadAttachment, UploadFailure } from '../../src/main/network/media-upload-api'
import { storageBucket } from '../../src/main/media/media-document'
import type { UploadDescriptor } from '../../src/main/storage/upload-protocol'

// backlog #274 (review 12-20 14:1x): an attachment whose connection is cut while the answer about its upload is being read went
// red («첨부 완료 정보를 확인하지 못했습니다») and stopped until the person pressed «다시 전송», though nothing had refused it.
// tdesktop fails a file only on the server's error answer (file_upload.cpp:762-763 → partFailed :1225-1228); a lost or busy
// answer (code < 0 or >= 500, FLOOD_WAIT) is asked again by itself (mtp_instance.cpp:1583-1640). Here too: cut off = the clock, and the queue goes on when the connection is back; only an answer that
// refuses or does not match is red. (The scheduled attachment's half of #274 is not in this version: it comes with 2-18.)
const uid = 'me1'
const bytes = Buffer.from('a small picture')
const upload: UploadDescriptor = { id: 'up1', name: 'p.jpg', kind: 'image', size: bytes.length, chatId: 'c1', contentType: 'image/jpeg',
  path: `chat_media/c1/${uid}/up1.jpg`, sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('base64'), session: null } as UploadDescriptor
const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }) }
const object = { bucket: storageBucket, name: upload.path, size: String(upload.size), contentType: upload.contentType, md5Hash: upload.md5,
  generation: '1', metadata: { ownerUid: uid, morseUploadId: upload.id, morseSourceSHA256: upload.sha256 }, downloadTokens: 'tok1' }
const sessionUrl = `https://firebasestorage.googleapis.com/v0/b/${storageBucket}/o?name=${encodeURIComponent(upload.path)}&upload_id=u1`
const whole = JSON.stringify(object)
// The answer's first half comes, then the connection is gone, as undici tells it.
const cut = () => new Response(new ReadableStream({ pull(controller) {
  if (!this.begun) { this.begun = true; controller.enqueue(new TextEncoder().encode(whole.slice(0, 40))) } else controller.error(new TypeError('terminated'))
}, begun: false } as UnderlyingDefaultSource & { begun: boolean }), { status: 200, headers: { 'X-Goog-Upload-Status': 'final' } })
const ok = (body: string, status = 200) => new Response(body, { status, headers: { 'X-Goog-Upload-Status': 'final' } })

function server(answers: { prepare?: () => Response; get: () => Response; bytes: () => Response }) {
  const seen: string[] = []
  globalThis.fetch = (async (url: string, init: { method: string; headers: Record<string, string> }) => {
    const command = init.headers?.['X-Goog-Upload-Command']
    if (url.includes('prepareMorseChatMedia')) { seen.push('prepare'); return answers.prepare?.() ?? new Response(JSON.stringify({ result: { ok: true, chatId: 'c1' } }), { status: 200 }) }
    if (init.method === 'GET') { seen.push('get'); return answers.get() }
    if (command === 'start') { seen.push('start'); return new Response('', { status: 200, headers: { 'X-Goog-Upload-URL': sessionUrl, 'X-Goog-Upload-Status': 'active' } }) }
    if (command === 'query') { seen.push('query'); return new Response('', { status: 200, headers: { 'X-Goog-Upload-Status': 'final', 'X-Goog-Upload-Size-Received': String(bytes.length) } }) }
    seen.push('bytes'); return answers.bytes()
  }) as typeof fetch
  return seen
}
const go = (from: UploadDescriptor = upload, confirmed = false) => uploadAttachment(auth as never, uid, from, bytes, async () => {}, () => {}, new AbortController().signal, confirmed)
const reason = async (from?: UploadDescriptor, confirmed?: boolean): Promise<string> => {
  try { await go(from, confirmed) } catch (error) { assert.ok(error instanceof UploadFailure, String(error)); return error.reason }
  throw new Error('went through')
}
const goesOn = (why: string) => {
  const row = { state: 'upload-failed', reason: why } as never
  assert.ok(waitingUpload(row), `${why}: the clock, not the failed mark`)
  assert.ok(resumableIntent(row), `${why}: the queue goes on by itself`)
}

test('#274 cut off while the finishing answers are read: the attachment waits with the clock, and the next try finds it up', async () => {
  server({ bytes: cut, get: cut })
  goesOn(await reason())
  // Back on: every byte is up already, so only what is there is read.
  const seen = server({ bytes: () => { throw new Error('no byte again') }, get: () => ok(whole) })
  assert.match(await go({ ...upload, session: sessionUrl }), /token=tok1$/)
  assert.deepEqual(seen, ['prepare', 'get'])
})

test('#274 cut off while a resumed attachment asks what is already there: it waits too', async () => {
  server({ bytes: cut, get: cut })
  goesOn(await reason({ ...upload, session: sessionUrl }))
  goesOn(await reason({ ...upload, session: sessionUrl }, true))
})

test('#274 an answer that came whole and does not match, or names no address, is still red', async () => {
  server({ bytes: () => ok(''), get: () => ok(JSON.stringify({ ...object, md5Hash: 'other' })) })
  assert.equal(await reason(), 'upload-conflict')
  server({ bytes: () => ok(''), get: () => ok(JSON.stringify({ ...object, downloadTokens: undefined })) })
  assert.equal(await reason(), 'upload-metadata')
})

test('#274 the room check put off — the proof had just expired, or the server is busy — waits; a refusal is red', async () => {
  const answer = (status: string, code: number) => () => new Response(JSON.stringify({ error: { status, message: 'x' } }), { status: code })
  for (const [status, code] of [['UNAUTHENTICATED', 401], ['RESOURCE_EXHAUSTED', 429], ['ABORTED', 409]] as const) {
    server({ prepare: answer(status, code), bytes: () => ok(whole), get: () => ok(whole) })
    goesOn(await reason())
  }
  server({ prepare: answer('PERMISSION_DENIED', 403), bytes: () => ok(whole), get: () => ok(whole) })
  assert.equal(await reason(), 'upload-permission')
})
