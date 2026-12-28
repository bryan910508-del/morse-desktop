import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './no-line'
import { mediaResources, storageBucket } from '../../src/main/media/media-document'
import { ChatMediaGrants, signedReadValid } from '../../src/main/media/chat-media-grant'
import { downloadMedia, storageRange } from '../../src/main/media/download-media'
import type { FirestoreDocument } from '../../src/main/network/firestore-values'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'

// B585 (A), receiving (contract B585-forward-media-copy.md «검토 정함 2–5», iOS server report 2026-11-18-b585-server.md §1 ·
// §7-1): a forwarded copy may name the original's object in another room's folder as gs://<bucket>/<path>. A member of
// this room reads it by asking authorizeMorseMediaRead({resourceURL, chatId, messageId}) for a ten-minute signed URL and
// reading that — a photo, an album, a voice message, a file, a video by ranges, and a photo's size copy (B364) alike.
// Review 17:0x: voice · file · size copy · video ranges, each with its own test.
const doc = (chat: string, id: string, fields: Record<string, string>): FirestoreDocument => ({
  name: `projects/talky-a38c3/databases/(default)/documents/chats/${chat}/messages/${id}`,
  fields: Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, { stringValue: value }])) as FirestoreDocument['fields'] })
const gs = (path: string) => `gs://${storageBucket}/${path}`
const token = (path: string) => `https://firebasestorage.googleapis.com/v0/b/${storageBucket}/o/${encodeURIComponent(path)}?alt=media&token=t`

test('a gs:// copy from another room is readable, with the message that carries it', () => {
  for (const [kind, path] of [['image', 'chat_media/roomA/p1.jpg'], ['voice', 'chat_files/roomA/v1.m4a'], ['file', 'chat_files/roomA/f1.bin'], ['video', 'chat_videos/roomA/m1.mp4']] as const) {
    const [resource] = mediaResources(doc('roomB', 'M1', { mediaUrl: gs(path), text: kind === 'video' ? gs(path) : '', fileName: 'a.pdf' }), ['roomB'], kind, false)
    assert.equal(resource?.path, path, kind)
    assert.equal(resource?.summary.available, true, kind)
    assert.deepEqual(resource?.shared, { chatId: 'roomB', messageId: 'M1' }, kind)
  }
  const [album] = mediaResources({ ...doc('roomB', 'M2', { mediaUrl: gs('chat_media/roomA/a0.jpg') }),
    fields: { ...doc('roomB', 'M2', { mediaUrl: gs('chat_media/roomA/a0.jpg') }).fields, mediaKeys: { arrayValue: { values: [{ stringValue: gs('chat_media/roomA/a0.jpg') }, { stringValue: gs('chat_media/roomA/a1.jpg') }] } } } as never }, ['roomB'], 'image', false)
  assert.deepEqual(album?.shared, { chatId: 'roomB', messageId: 'M2' })
})

test('what stays as it was: this room\'s own objects, a token address elsewhere, an inquiry, a channel, an odd path', () => {
  const own = mediaResources(doc('roomB', 'M1', { mediaUrl: gs('chat_media/roomB/p.jpg') }), ['roomB'], 'image', false)[0]
  assert.equal(own?.path, 'chat_media/roomB/p.jpg'); assert.equal(own?.shared, undefined, 'a member reads its own room by its token, as before')
  assert.equal(mediaResources(doc('roomB', 'M1', { mediaUrl: token('chat_media/roomA/p.jpg') }), ['roomB'], 'image', false)[0]?.path, null, 'a bearer address of another room is not this')
  assert.equal(mediaResources(doc('roomB', 'M1', { mediaUrl: gs('chat_media/roomA/p.jpg') }), 'inq1', 'image', false, 'inquiry')[0]?.path, null, 'inquiry media is outside B585')
  for (const path of ['channel_posts/c/p.jpg', 'chat_media/roomA/x/p.jpg', 'chat_media/../p.jpg', 'chat_files/roomA/p.jpg']) {
    assert.equal(mediaResources(doc('roomB', 'M1', { mediaUrl: gs(path) }), ['roomB'], 'image', false)[0]?.path, null, path)
  }
  assert.equal(mediaResources(doc('roomB', 'M1', { mediaUrl: `gs://other-bucket/chat_media/roomA/p.jpg` }), ['roomB'], 'image', false)[0]?.path, null)
})

test('only a signed read of that very object is taken (Android signedFor)', () => {
  const path = 'chat_media/roomA/p 1.jpg'
  const good = `https://storage.googleapis.com/${storageBucket}/chat_media/roomA/p%201.jpg?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Signature=abc`
  assert.equal(signedReadValid(good, path), true)
  for (const bad of [good.replace('https:', 'http:'), good.replace('storage.googleapis.com', 'evil.example'), good.replace('storage.googleapis.com', 'storage.googleapis.com:8443'),
    good.replace('X-Goog-Signature=abc', 'X-Goog-Other=abc'), good.replace('p%201.jpg', 'q.jpg'), good.replace('https://', 'https://u:p@'), 'not a url']) {
    assert.equal(signedReadValid(bad, path), false, bad)
  }
})

const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'ac' }) } as unknown as ReadCredentials
const signed = (path: string, n: number) => `https://storage.googleapis.com/${storageBucket}/${path}?X-Goog-Signature=s${n}`
function grants(now: () => number, expiresIn = 600_000) {
  const calls: Record<string, unknown>[] = []
  const value = new ChatMediaGrants(async (_auth, name, data) => {
    assert.equal(name, 'authorizeMorseMediaRead')
    calls.push(data)
    const path = String(data.resourceURL).slice(`gs://${storageBucket}/`.length)
    return { ok: true, resourceURL: data.resourceURL, downloadURL: signed(path, calls.length), expiresAtMs: now() + expiresIn }
  }, now)
  return { value, calls }
}

test('the grant asks with the object, the room and the message; it is kept in memory until a minute before it ends', async () => {
  let now = 1_000_000
  const { value, calls } = grants(() => now)
  const at = { chatId: 'roomB', messageId: 'M1' }
  assert.equal(await value.url(auth, 'chat_media/roomA/p.jpg', at, auth.signal), signed('chat_media/roomA/p.jpg', 1))
  assert.deepEqual(calls[0], { resourceURL: gs('chat_media/roomA/p.jpg'), chatId: 'roomB', messageId: 'M1' })
  now += 500_000
  await value.url(auth, 'chat_media/roomA/p.jpg', at, auth.signal)
  assert.equal(calls.length, 1, 'eight minutes in, the same signed read')
  now += 50_000
  await value.url(auth, 'chat_media/roomA/p.jpg', at, auth.signal)
  assert.equal(calls.length, 2, 'under a minute left: asked again once')
  await value.url(auth, 'chat_media/roomA/p.jpg', at, auth.signal, true)
  assert.equal(calls.length, 3, 'a refused signed read asks again')
})

test('a size copy (B364 @m · @x) is asked for by the message that shows the original', async () => {
  const { value, calls } = grants(() => 0)
  const [resource] = mediaResources(doc('roomB', 'M1', { mediaUrl: gs('chat_media/roomA/p.jpg') }), ['roomB'], 'image', false)
  const copy = { ...resource!, path: 'chat_media/roomA/p@m.jpg' }
  await value.url(auth, copy.path, copy.shared!, auth.signal)
  assert.deepEqual(calls[0], { resourceURL: gs('chat_media/roomA/p@m.jpg'), chatId: 'roomB', messageId: 'M1' })
  const previews = readFileSync('src/main/media/photo-previews.ts', 'utf8')
  assert.match(previews, /downloadMedia\(this\.credentials, \{ \.\.\.resource, path, summary: \{ \.\.\.resource\.summary, size: undefined \} \}, signal/, 'the size copy keeps the resource (and its message) and changes only the path')
})

function serve(handler: (url: string, init: RequestInit) => Response): { requests: { url: string; headers: Headers }[]; restore: () => void } {
  const before = globalThis.fetch, requests: { url: string; headers: Headers }[] = []
  globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input), headers = new Headers(init.headers)
    if (url.includes('cloudfunctions.net')) throw new Error('no callable in this test')
    requests.push({ url, headers })
    return handler(url, init)
  }) as typeof fetch
  return { requests, restore: () => { globalThis.fetch = before } }
}

test('a photo, a voice message and a file of another room come by the signed read, with no token sent; a refusal asks once more', async () => {
  for (const [kind, path] of [['image', 'chat_media/roomA/p.jpg'], ['voice', 'chat_files/roomA/v.m4a'], ['file', 'chat_files/roomA/f.bin']] as const) {
    let refused = false
    const server = serve(url => {
      if (url.endsWith('s1') && !refused) { refused = true; return new Response('expired', { status: 403 }) }
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-length': '3' } })
    })
    try {
      const { value, calls } = grants(() => 0)
      const [resource] = mediaResources(doc('roomB', 'M1', { mediaUrl: gs(path), fileName: 'f.bin' }), ['roomB'], kind, false)
      const bytes = await downloadMedia(auth, resource!, auth.signal, () => {}, () => {}, undefined, value)
      assert.deepEqual([...bytes], [1, 2, 3], kind)
      assert.equal(calls.length, 2, `${kind}: the 403 asked for a new grant once`)
      assert.ok(server.requests.every(request => request.url.startsWith('https://storage.googleapis.com/') && !request.headers.has('authorization') && !request.headers.has('x-firebase-appcheck')), kind)
    } finally { server.restore() }
  }
})

test('a video of another room plays by ranges of the signed read (B371), never whole', async () => {
  const path = 'chat_videos/roomA/m.mp4'
  const server = serve((_url, init) => {
    const range = new Headers(init.headers).get('range')
    assert.equal(range, 'bytes=0-3')
    return new Response(new Uint8Array([9, 9, 9, 9]), { status: 206, headers: { 'content-range': 'bytes 0-3/100', 'x-goog-generation': '7' } })
  })
  try {
    const { value, calls } = grants(() => 0)
    const [resource] = mediaResources(doc('roomB', 'M1', { mediaUrl: gs(path), text: gs(path) }), ['roomB'], 'video', false)
    assert.equal(resource?.streamable, true)
    const part = await storageRange(auth, path, [], resource!.shared, value)(0, 3, auth.signal)
    assert.deepEqual([part.status, part.total, [...part.bytes]], [206, 100, [9, 9, 9, 9]])
    assert.equal(calls.length, 1)
    assert.ok(!server.requests[0]!.headers.has('authorization'))
  } finally { server.restore() }
  const session = readFileSync('src/main/media/media-session.ts', 'utf8')
  assert.match(session, /storageRange\(this\.credentials, path, undefined, owner\.resource\.shared\)/)
})

test('the signed read stays in memory: nothing of it is written or logged', () => {
  const source = readFileSync('src/main/media/chat-media-grant.ts', 'utf8')
  assert.doesNotMatch(source, /writeFile|appendFile|diagnostic|console\.|localStorage|INSERT/)
})
