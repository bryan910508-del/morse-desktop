import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelHome } from '../../src/main/accounts/channel-home'
import { ChannelPostPictures } from '../../src/main/accounts/channel-post-pictures'
import type { MediaCache } from '../../src/main/accounts/media-cache'
import * as captured from '../../src/main/media/capture-metadata'
import { type MediaResource, storageBucket } from '../../src/main/media/media-document'
import { partBytes, type RangeFetch } from '../../src/main/media/ranged-video'
import { VideoFrames } from '../../src/main/media/video-frames'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import { videoFrame } from '../../src/renderer/src/history/video-frame'

// The review's reading of 0.241.63 (12-23 23:5x): what it found in 054b25c67, each with its number there.
const settle = (ms = 10) => new Promise(resolve => setTimeout(resolve, ms))
const text = (value: string) => Buffer.from(value, 'latin1')
const box = (type: string, ...parts: (Buffer | string)[]) => { const body = Buffer.concat(parts.map(part => typeof part === 'string' ? text(part) : part)), head = Buffer.alloc(8); head.writeUInt32BE(body.length + 8); head.write(type, 4, 'latin1'); return Buffer.concat([head, body]) }

test('① a sticker says no place, neither in a set nor in the favourites, and its id is that of the bytes that go', () => {
  const place = '+37.5670+126.9780/', film = Buffer.concat([box('ftyp', 'isom\0\0\0\0isom'), box('moov', box('mvhd', Buffer.alloc(100, 5)), box('udta', box('\u00a9xyz', '\0\x12\x15\xc7', place))), box('mdat', 'PICTURE-SAMPLES')])
  const gif = Buffer.concat([text('GIF89a'), Buffer.alloc(7), text('!\xff\x0bXMP DataXMP<x:xmpmeta><rdf:Description exif:GPSLatitude="37,34.5N" tiff:Orientation="6"/></x:xmpmeta>;')])
  const clean = (captured as { stickerToSend?(bytes: Uint8Array): Uint8Array }).stickerToSend!
  for (const [bytes, said, kept] of [[film, place, 'PICTURE-SAMPLES'], [gif, '37,34.5N', 'tiff:Orientation="6"']] as const) {
    const before = Buffer.from(bytes), out = Buffer.from(clean(bytes))
    assert.ok(bytes.equals(before), 'the editor keeps its own'); assert.equal(out.length, bytes.length)
    assert.ok(bytes.includes(said) && !out.includes(said) && out.includes(kept))
    // Said again on its way to the server, it stays the same file, so its id does too.
    assert.ok(Buffer.from(clean(out)).equals(out))
  }
  const session = readFileSync('src/main/accounts/session.ts', 'utf8'), main = readFileSync('src/main/index.ts', 'utf8'), editor = readFileSync('src/renderer/src/history/sticker-editor.tsx', 'utf8')
  assert.match(session, /this\.stickerLibrary\.faveBytes\(stickerToSend\(bytes\)\)\n/); assert.match(session, /this\.stickerPacks\.addToPack\(setId, stickerToSend\(bytes\), still\)/)
  assert.match(main, /return stickerToSend\(cropped \?\? bytes\)/); assert.doesNotMatch(editor, /: source\.bytes\n/, 'the editor sends what main gave back, never what was picked')
})

test('② the channels tab opened again while its feed is read asks at once for the pictures it had', () => {
  const credentials = { signal: new AbortController().signal, authorize: async () => { throw new Error('no line in a test') } } as unknown as ReadCredentials
  const home = new ChannelHome('me', credentials, { items: () => [], status: () => 'ready', document: () => null }, () => true, () => {})
  const state = home as unknown as { feed: unknown[]; job: AbortController | null; jobSignature: string; images: { setWanted(keys: string[]): void } }, wanted: string[][] = []
  state.feed = [{ channelId: 'a', post: { id: 'p1' } }]; state.job = new AbortController(); state.jobSignature = ''
  state.images.setWanted = keys => { wanted.push(keys) }
  home.open(); assert.deepEqual(wanted, [['a/p1']]); assert.equal(state.job?.signal.aborted, false, 'the reading goes on')
  home.close(); home.open(); assert.deepEqual(wanted, [['a/p1'], ['a/p1']], 'and what it shows stays while it is closed (#638)')
  state.images.setWanted = () => {}; state.job = null; home.closeAll()
})

test('③ another post pinned is another place, so all of its pictures are asked for', () => {
  assert.match(readFileSync('src/renderer/src/channels/channel-section.tsx', 'utf8'), /<div key=\{pinnedPost\.id\} className="channel-post-row"/)
})

test('④ a video gone from the screen does not hold up the next: its reading stops in main, and the line goes on', async () => {
  const head = Buffer.alloc(5 * partBytes, 1); head.write('\0\0\0\x18ftypisom', 0, 'latin1')
  let slow = true, reads = 0
  const range: RangeFetch = (start, end, signal) => { reads++
    return slow ? new Promise((_done, fail) => signal.addEventListener('abort', () => fail(signal.reason), { once: true })) : Promise.resolve({ status: 206, bytes: Buffer.from(head.subarray(start, end + 1)), total: head.length, version: 'v1' }) }
  const cache = { read: async () => null, write: () => {}, delete: () => {} } as unknown as MediaCache
  const credentials = { signal: new AbortController().signal, authorize: async () => { throw new Error('no line in a test') } } as unknown as ReadCredentials
  const frames = new VideoFrames(credentials, () => ({ path: 'chat_videos/a.mp4', summary: { index: 0, kind: 'video', name: 'v', available: true, blind: false } }) as unknown as MediaResource, cache, () => range)
  const request = { requestId: 'r1', messageId: 'm1', version: '1:0', index: 0 }, left = new AbortController(), asked = (frames.ask as (...all: unknown[]) => Promise<unknown>).call(frames, 'c1', request, 8 << 20, left.signal)
  await settle(); left.abort()
  assert.equal(await Promise.race([asked, settle(200).then(() => 'still reading')]), null)
  slow = false; const again = await frames.ask('c1', request, 8 << 20); assert.ok(again && 'token' in again, 'it was not called one that cannot be drawn'); assert.equal(reads, 2)
  frames.close()

  // The window's side: the second one's turn comes as soon as the first is gone, and an address that came too late is given back.
  const told: string[] = [], pending = new Map<string, (answer: null) => void>(), before = (globalThis as { window?: unknown }).window
  ;(globalThis as { window?: unknown }).window = { morse: {
    videoFrame: (_uid: string, _chat: string, each: { requestId: string }) => { told.push(`ask ${each.requestId}`); return each.requestId === 'late' ? Promise.resolve({ token: 't1', at: .1 }) : each.requestId === 'first' ? new Promise(done => pending.set('first', done as never)) : Promise.resolve({ frame: 'AAAA' }) },
    cancelVideoFrame: async (_uid: string, id: string) => { told.push(`cancel ${id}`); pending.get(id)?.(null) },
    keepVideoFrame: async (_uid: string, token: string, bytes: unknown) => { told.push(`keep ${token} ${String(bytes)}`); return null } } }
  try {
    const gone = new AbortController(), first = videoFrame('me', 'c1', { ...request, requestId: 'first' }, true, gone.signal), second = videoFrame('me', 'c1', { ...request, requestId: 'second' }, true, new AbortController().signal)
    await settle(); assert.deepEqual(told, ['ask first']); gone.abort()
    assert.equal(await Promise.race([second, settle(200).then(() => 'waiting')]), 'AAAA'); assert.equal(await first, null); assert.deepEqual(told, ['ask first', 'cancel first', 'ask second'])
    told.length = 0
    const passed = new AbortController(), late = videoFrame('me', 'c1', { ...request, requestId: 'late' }, true, passed.signal)
    await Promise.resolve(); await Promise.resolve(); passed.abort()
    await Promise.race([late, settle(200)]); assert.ok(!told.includes('ask late') || told.includes('keep t1 null'), told.join(' · '))
  } finally { (globalThis as { window?: unknown }).window = before }
})

test('⑤ a channel picture whose time was up is begun once more by itself, with more time; then it is a line that dropped', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), md5 = createHash('md5').update(png).digest('base64')
  const net = globalThis.fetch, time = AbortSignal.timeout, timers: { ms: number; up: AbortController }[] = []; let slow = true
  AbortSignal.timeout = ms => { if (ms !== 45_000 && ms !== 120_000) return time.call(AbortSignal, ms); const up = new AbortController(); timers.push({ ms, up }); return up.signal }
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('authorizeMorseMediaRead')) return new Response(JSON.stringify({ result: { ok: true, resourceURL: (JSON.parse(String(init?.body)) as { data: { resourceURL: string } }).data.resourceURL } }), { status: 200 })
    if (slow) return new Promise<Response>((_done, fail) => { init?.signal?.addEventListener('abort', () => fail(init.signal!.reason), { once: true }) })
    const object = decodeURIComponent(url.split('/o/')[1]!.split('?')[0]!)
    if (!url.includes('alt=media')) return new Response(JSON.stringify({ bucket: storageBucket, name: object, size: String(png.length), generation: '1', metageneration: '1', md5Hash: md5, contentType: 'image/png', metadata: { postId: 'late1' } }), { status: 200 })
    return new Response(new Uint8Array(png), { status: 200, headers: { 'content-length': String(png.length), 'content-type': 'image/png', 'x-goog-hash': `crc32c=AAAAAA==,md5=${md5}`, 'x-goog-generation': '1', 'x-goog-metageneration': '1', 'x-goog-meta-postId': 'late1' } })
  }) as typeof fetch
  const credentials = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 60000 }) } as unknown as ReadCredentials
  const key = 'ch1/late1/0', pictures = new ChannelPostPictures(credentials, () => ({ path: 'channel_posts/ch1/late1-0.png', video: false, postId: 'late1', blur: '', width: 1, height: 1 }), () => {}, '__channel-post-picture')
  const up = async (which: number) => { for (let i = 0; i < 50 && timers.length <= which; i++) await settle(); timers[which]?.up.abort(new DOMException('time', 'TimeoutError')); await settle(50) }
  try {
    pictures.setWanted([key]); await up(0)
    assert.equal(pictures.snapshot(key)?.status, 'loading', 'its ring, not an arrow'); assert.deepEqual(timers.map(each => each.ms), [45_000, 120_000])
    await up(1); assert.equal(pictures.snapshot(key)?.status, 'held', 'not without end')
    slow = false; pictures.setWanted([key]); await settle(100); assert.equal(pictures.snapshot(key)?.status, 'ready', 'and the server’s next list asks again')
  } finally { globalThis.fetch = net; AbortSignal.timeout = time; pictures.close() }
})

test('⑥ · ⑦ the viewer opens again only once the posts are read; a chat’s picture asked for under the lock is refused, not answered', () => {
  const viewer = readFileSync('src/renderer/src/channels/channel-media-viewer.tsx', 'utf8')
  assert.match(viewer, /if \(media \|\| reading \|\| had\.current !== selectionId \|\| again\.current === index\) return/); assert.match(viewer, /\}, \[media, reading, selectionId, index\]\)/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /if \(this\.closed\) return null\n[^\n]*\n\s+if \(this\.locked\) throw new Error\(tr\('화면 잠금을 해제해 주세요\.'\)\)\n[^\n]*\n[^\n]*'Not sent yet'\)\n\s+if \(!(?:limits|settings)\) return this\.photoPreviews\.load/)
  assert.match(session, /opened\(chatId\)\.then\(\(\) => \{ if \(this\.locked\) throw new Error/)
  assert.match(readFileSync('src/renderer/src/history/message.tsx', 'utf8'), /\.catch\(\(\) => \{ if \(alive\) step\('refused'\) \}\)/)
})
