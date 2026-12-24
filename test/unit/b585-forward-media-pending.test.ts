import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { localMediaOf, pendingText } from '../../src/main/messaging/outbox'
import { mediaResources, storageBucket } from '../../src/main/media/media-document'
import { ChatMediaGrants } from '../../src/main/media/chat-media-grant'
import { downloadMedia, MediaFailure } from '../../src/main/media/download-media'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'
import type { FirestoreDocument } from '../../src/main/network/firestore-values'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'

// Review 17:2x — D-B585-1 (Desktop found it, cross-android-b585.md §3): a shared copy is queued with no upload, so while it
// waits its bubble was drawn from nothing — a voice message an empty text bubble, an album a single slot. It now reads as
// its kind (음성 메시지 · 사진 N장 · 동영상 · the file's name) and an album keeps a slot per photo.
// D1 (Android found it): a refused grant is «no such media» (contract «정함 5»: permission-denied = none), worded as 404 is.
const gs = (path: string) => `gs://${storageBucket}/${path}`
const row = (wire: Record<string, unknown>) => ({ wire: { id: 'A', chatId: 't1', senderId: 'me', isSilent: false, isEncrypted: false, protocolVersion: 3, ...wire }, parts: undefined, upload: undefined,
  text: typeof wire.text === 'string' ? wire.text : '' }) as never

test('D-B585-1: a shared copy waiting to go reads as its kind, never empty nor its address', () => {
  assert.equal(pendingText(row({ type: 'voice', text: '', mediaUrl: gs('chat_files/src/v.m4a') })), '음성 메시지')
  assert.equal(pendingText(row({ type: 'image', text: gs('chat_media/src/a.jpg'), mediaUrl: gs('chat_media/src/a.jpg') })), '사진')
  assert.equal(pendingText(row({ type: 'image', text: gs('chat_media/src/a.jpg'), mediaUrl: gs('chat_media/src/a.jpg'), mediaKeys: [gs('chat_media/src/a.jpg'), gs('chat_media/src/b.jpg'), gs('chat_media/src/c.jpg')] })), '사진 3장')
  assert.equal(pendingText(row({ type: 'video', text: gs('chat_videos/src/m.mp4'), mediaUrl: gs('chat_videos/src/m.mp4') })), '동영상')
  assert.equal(pendingText(row({ type: 'file', text: 'report.pdf', fileName: 'report.pdf', mediaUrl: gs('chat_files/src/f.bin') })), 'report.pdf')
  assert.equal(pendingText(row({ type: 'text', text: '안녕' })), '안녕', 'a text is its text')
})

test('D-B585-1: a shared album waiting to go keeps a slot per photo', () => {
  const keys = [gs('chat_media/src/a.jpg'), gs('chat_media/src/b.jpg')]
  const media = localMediaOf(row({ type: 'image', text: keys[0], mediaUrl: keys[0], mediaKeys: keys, imageWidthsPx: [10, 20], imageHeightsPx: [10, 20] }))
  assert.deepEqual(media?.parts.map(part => part.index), [0, 1])
  assert.equal(localMediaOf(row({ type: 'image', text: keys[0], mediaUrl: keys[0] }))?.parts.length, 1)
})

const doc = (fields: Record<string, string>): FirestoreDocument => ({ name: 'projects/talky-a38c3/databases/(default)/documents/chats/roomB/messages/M1',
  fields: Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, { stringValue: value }])) as FirestoreDocument['fields'] })
const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'ac' }) } as unknown as ReadCredentials
const resource = () => mediaResources(doc({ mediaUrl: gs('chat_media/roomA/p.jpg') }), ['roomB'], 'image', false)[0]!

async function failure(grants: ChatMediaGrants, status = 200): Promise<MediaFailure> {
  const before = globalThis.fetch
  globalThis.fetch = (async () => new Response(status === 200 ? new Uint8Array([1]) : 'no', { status })) as typeof fetch
  try { await downloadMedia(auth, resource(), auth.signal, () => {}, () => {}, undefined, grants); throw new Error('read') }
  catch (error) { assert.ok(error instanceof MediaFailure, String(error)); return error }
  finally { globalThis.fetch = before }
}
test('D1: a grant refused or a signed read refused twice is «no such media»; the status stays for the size copy\'s fallback', async () => {
  for (const code of ['PERMISSION_DENIED', 'NOT_FOUND']) {
    const refused = await failure(new ChatMediaGrants(async () => { throw new MorseCallableFailure('answered', code) }))
    assert.equal(refused.message, '첨부 원본이 삭제되었거나 없습니다.', code)
    assert.equal(refused.status, code === 'NOT_FOUND' ? 404 : 403)
  }
  const signed = `https://storage.googleapis.com/${storageBucket}/chat_media/roomA/p.jpg?X-Goog-Signature=s`
  const expired = await failure(new ChatMediaGrants(async () => ({ ok: true, resourceURL: gs('chat_media/roomA/p.jpg'), downloadURL: signed, expiresAtMs: 9e15 })), 403)
  assert.deepEqual([expired.message, expired.status], ['첨부 원본이 삭제되었거나 없습니다.', 403])
  const busy = await failure(new ChatMediaGrants(async () => { throw new MorseCallableFailure('answered', 'RESOURCE_EXHAUSTED') }))
  assert.equal(busy.message, '첨부를 불러오지 못했습니다. 다시 시도해 주세요.', 'a busy server is not «none»')
  const previews = readFileSync('src/main/media/photo-previews.ts', 'utf8')
  assert.match(previews, /error\.status === 404 \|\| error\.status === 403/, 'a size copy refused still falls back to the original')
})
