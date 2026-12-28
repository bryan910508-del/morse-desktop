import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import './no-line'
import { grantedRange } from '../../src/main/network/granted-range'
import { storageBucket } from '../../src/main/media/media-document'
import { partBytes, RangedVideo, type RangeFetch } from '../../src/main/media/ranged-video'
import { registerMediaCache, type MediaCache } from '../../src/main/accounts/media-cache'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'

// Release review 11-30 (reports/review/2026-11-30-fable-release-review.md §3, small items D3 · D4 · D6), review 11-30 02:4x.
const video = Buffer.alloc(3 * partBytes + 1000, 7)
video.writeUInt32BE(32, 0); video.write('ftyp', 4, 'latin1'); video.write('isom', 8, 'latin1')
const md5 = createHash('md5').update(video).digest('base64')
const credentials = () => ({ signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 60000 }) }) as unknown as ReadCredentials
function recordingStore() {
  const reads: string[] = [], writes: string[] = []
  return { reads, writes, read: async (path: string) => { reads.push(path); return null }, has: async () => false, write: (path: string) => { writes.push(path) }, delete: () => {},
    usage: async () => 0, clear: async () => {}, close: () => {} }
}
const settle = () => new Promise(resolve => setTimeout(resolve, 5))

// D4: a video over the caller's cap is downloaded whole (and refused there) — but its first part was already put in a
// slice, and close() wrote that slice and its meta to the account's cache: 1 MiB kept for each such video opened.
test('D4: a video over the cap is not streamed, and nothing of it is kept in the cache', async () => {
  const fetchRange: RangeFetch = async (start, end) => ({ status: 206, bytes: Buffer.from(video.subarray(start, end + 1)), total: video.length, version: '42' })
  const store = recordingStore()
  const over = new RangedVideo({}, 'chats/c1/v-over.mp4', fetchRange, store, () => {})
  const start = over.start as unknown as (fits: (total: number) => boolean) => Promise<'stream' | 'whole'>
  assert.equal(await start.call(over, total => total < 2 * partBytes), 'whole', 'over the cap: read whole, as the caller does today')
  over.close()
  assert.deepEqual(store.writes, [], 'no slice and no meta of a video that was not streamed')
  const under = new RangedVideo({}, 'chats/c1/v-under.mp4', fetchRange, store, () => {})
  assert.equal(await (under.start as unknown as typeof start).call(under, total => total < 10 * partBytes), 'stream', 'under the cap it streams as before')
  under.close()
})

// D3: a channel story's video, streamed (B371 2판), went into the account's media cache — whole once played through
// (31 days / 1 GB) — after the story itself ended. Before B371 2판, and for another person's story video still, it is
// held in memory only (channel-stories.ts `held`, story-media-cache.ts); iOS keeps a channel or story video in a
// temporary file (reports/ios/2026-11-08-b371-facts.md).
test('D3: a channel story video plays from Storage ranges without anything read from or kept in the account cache', async () => {
  const { ChannelStories } = await import('../../src/main/accounts/channel-stories')
  const { documents } = await import('../../src/main/network/firestore-values')
  const auth = credentials(), cache = recordingStore()
  registerMediaCache(auth, cache as unknown as MediaCache)
  const now = Date.now(), storyPath = `${documents}/channels/ch1/stories/c1`, object = 'stories/channel/ch1/c1.mp4'
  const story = { ownerType: 'channel', ownerId: 'ch1', storyId: 'c1', authorId: 'owner1', collection: 'channel', privacy: 'channel', storyPath, source: 'audience',
    createdAt: now - 1000, expiresAt: now + 86400000, caption: '', mediaType: 'video', hasThumbnail: false, audio: 'none',
    mediaURL: `gs://${storageBucket}/${object}`, thumbnailURL: null, audioURL: null, version: '1:0' } as never
  const feed = { feedStories: () => [story], mark: () => undefined, noteRead: () => false, inFeed: () => true, storyDeleted: () => {} }
  const stories = new ChannelStories('me', auth, () => true, () => {}, feed as never)
  stories.setVisible(['ch1'])
  for (let i = 0; i < 50 && !stories.snapshot()?.ch1; i++) await settle()
  const original = globalThis.fetch
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('authorizeMorseMediaRead')) return new Response(JSON.stringify({ result: { ok: true, resourceURL: `gs://${storageBucket}/${object}` } }), { status: 200 })
    if (url.includes('Reaction') || url.includes(':runQuery') || url.includes('documents')) return new Response('{}', { status: 404 })
    const m = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get('range') ?? '')
    if (!m) return new Response(new Uint8Array(video), { status: 200, headers: { 'content-type': 'video/mp4' } })
    const start = Number(m[1]), end = Math.min(Number(m[2]), video.length - 1)
    return new Response(new Uint8Array(video.subarray(start, end + 1)), { status: 206, headers: { 'content-type': 'video/mp4', 'content-range': `bytes ${start}-${end}/${video.length}`,
      'x-goog-generation': '42', 'x-goog-hash': `md5=${md5}`, 'x-goog-meta-storyId': 'c1', 'x-goog-meta-ownerUid': 'owner1' } })
  }) as typeof fetch
  try {
    const media = await stories.media('ch1', 'c1')
    const answer = stories.response(media.url.split('/').pop()!, new Request(media.url, { headers: { Range: 'bytes=0-' } }))
    assert.equal(answer.status, 206)
    assert.ok(Buffer.from(await answer.arrayBuffer()).equals(video), 'the whole video plays')
    for (let i = 0; i < 10; i++) await settle()
    assert.deepEqual(cache.writes.filter(path => path.startsWith(object)), [], 'nothing of the story is kept on the disk')
    assert.deepEqual(cache.reads.filter(path => path.startsWith(object)), [], 'and nothing is looked for there')
  } finally { globalThis.fetch = original; stories.close() }
})

// D6: one grant serves the parts asked while it lives, but it was asked under the first part's signal — that part's
// end (its idle time, or its waiter leaving) ended the grant call, and every part waiting on it failed with it. tdesktop
// asks a file reference once for each origin and each loader waits on it alone: a loader that goes drops only its own
// handler (apiwrap.cpp:2784-2820 requestFileReference, :2841 crl::guard(task, …)).
test('D6: a part that leaves while the shared grant is asked does not fail the part waiting on the same grant', async () => {
  const auth = credentials(), path = 'channel_videos/ch1/v1.mp4', log: string[] = []
  let release: () => void = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  const original = globalThis.fetch
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('authorizeMorseMediaRead')) {
      log.push('grant')
      await new Promise<void>((resolve, reject) => {
        const signal = init?.signal
        if (signal?.aborted) { reject(signal.reason); return }
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
        void gate.then(resolve)
      })
      return new Response(JSON.stringify({ result: { ok: true, resourceURL: `gs://${storageBucket}/${path}` } }), { status: 200 })
    }
    const range = new Headers(init?.headers).get('range') ?? ''
    log.push(range)
    const m = /^bytes=(\d+)-(\d+)$/.exec(range)!, start = Number(m[1]), end = Math.min(Number(m[2]), video.length - 1)
    return new Response(new Uint8Array(video.subarray(start, end + 1)), { status: 206, headers: { 'content-type': 'video/mp4', 'content-range': `bytes ${start}-${end}/${video.length}`,
      'x-goog-generation': '42', 'x-goog-hash': `md5=${md5}`, 'x-goog-meta-postId': 'p1' } })
  }) as typeof fetch
  try {
    const fetch = grantedRange(auth, path, { label: 'Channel media', custom: { postId: 'p1' }, contentTypes: ['video/mp4'] }, () => 0, [])
    const leaving = new AbortController()
    const first = fetch(0, partBytes - 1, leaving.signal)
    const second = fetch(partBytes, 2 * partBytes - 1, new AbortController().signal).then(value => ({ value }), (error: unknown) => ({ error }))
    await settle()
    leaving.abort(new Error('the first part left'))
    await assert.rejects(first, 'the part that left ends')
    release()
    const outcome = await second
    assert.ok('value' in outcome, `the part that stayed is answered (it failed: ${'error' in outcome ? String(outcome.error) : ''})`)
    const answer = outcome.value
    assert.equal(answer.status, 206)
    assert.ok(answer.bytes.equals(video.subarray(partBytes, 2 * partBytes)))
    assert.equal(log.filter(entry => entry === 'grant').length, 1, 'the one grant served the part that stayed')
  } finally { globalThis.fetch = original }
})
