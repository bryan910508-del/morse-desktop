import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mock, test } from 'node:test'
import './no-line'
import { ChannelStories } from '../../src/main/accounts/channel-stories'
import { OwnStoryAudio } from '../../src/main/accounts/own-story-audio'
import { OwnStoryPhoto } from '../../src/main/accounts/own-story-photo'
import { OwnStoryVideo } from '../../src/main/accounts/own-story-video'
import { storageBucket } from '../../src/main/media/media-document'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import { documents } from '../../src/main/network/firestore-values'

// #630 for stories (review 12-23): a story's video, picture and sound were cut 45 s after they were asked for, a channel story's file after 120 s,
// though they were still coming: on a slow line a large one never opened. They are given up when nothing has come for 30 s, as an attachment is.
const auth = () => ({ signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }) }) as unknown as ReadCredentials
const tick = async (): Promise<void> => { for (let i = 0; i < 30; i++) await Promise.resolve(); await new Promise(resolve => setImmediate(resolve)) }
// 40 × 40, as far as its header is read (background-photo-bytes.ts).
const jpeg = Buffer.alloc(4000, 7); jpeg.set([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 40, 0, 40, 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0], 0); jpeg.set([0xff, 0xd9], 3998)
const mp4 = Buffer.alloc(4000, 7); mp4.writeUInt32BE(32, 0); mp4.write('ftypisom', 4, 'latin1')
const m4a = Buffer.alloc(4000, 7); m4a.writeUInt32BE(32, 0); m4a.write('ftypM4A ', 4, 'latin1')

// Storage gives a tenth of the object every `every` ms, `parts` times, then nothing. On a clock the test moves.
async function read(bytes: Buffer, type: string, custom: Record<string, string>, every: number, parts: number, begin: () => Promise<unknown>, seconds: number): Promise<{ ended: boolean; error: string }> {
  let asked = false
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  mock.method(AbortSignal, 'timeout', (ms: number) => { const out = new AbortController(); setTimeout(() => out.abort(new DOMException('Timed out', 'TimeoutError')), ms); return out.signal })
  mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('authorizeMorseMediaRead')) return new Response(JSON.stringify({ result: { ok: true, resourceURL: (JSON.parse(String(init?.body)) as { data: { resourceURL: string } }).data.resourceURL } }), { status: 200 })
    if (!url.includes('alt=media')) return new Response('{}', { status: 404 })
    asked = true
    const body = new ReadableStream<Uint8Array>({ start(controller) {
      init?.signal?.addEventListener('abort', () => { try { controller.error(init.signal!.reason) } catch { /* over */ } }, { once: true })
      const give = (at: number): void => {
        if (at === parts) { if (parts === 10) controller.close(); return }
        controller.enqueue(new Uint8Array(bytes.subarray(at * bytes.length / 10, (at + 1) * bytes.length / 10))); setTimeout(() => { if (!init?.signal?.aborted) give(at + 1) }, every)
      }
      give(0)
    } })
    return new Response(body, { status: 200, headers: { 'content-type': type, 'content-length': String(bytes.length), 'x-goog-generation': '42', 'x-goog-hash': `md5=${createHash('md5').update(bytes).digest('base64')}`,
      ...Object.fromEntries(Object.entries(custom).map(([key, value]) => [`x-goog-meta-${key}`, value])) } })
  })
  let ended = false, error = ''
  // What is done on the disk before the file is asked for, and after it ends, takes real time: the clock of the test stands still for it (a Windows run, 12-25).
  const still = async (until: () => boolean): Promise<void> => { for (const from = performance.now(); !until() && performance.now() - from < 10000;) await tick() }
  try {
    await tick()
    void begin().then(() => { ended = true }, failure => { ended = true; error = String(failure) })
    await still(() => asked || ended)
    for (let gone = 0; gone < seconds && !ended; gone++) { mock.timers.tick(1000); await tick() }
    await still(() => ended)
    return { ended, error }
  } finally { mock.timers.reset(); mock.restoreAll() }
}
const own = (kind: 'video' | 'photo' | 'audio') => {
  const credentials = auth(), path = `stories/user/u1/s1.${kind === 'video' ? 'mp4' : kind === 'photo' ? 'jpg' : 'm4a'}`
  const story = { id: 's1', version: '1:0', privacy: 'contacts', mediaType: kind === 'video' ? 'video' : 'image', audio: kind === 'audio' ? 'attached' : 'none', expires: Date.now() + 3600000 } as never
  const request = { selectionId: 'v1', storyId: 's1', version: '1:0', ...(kind === 'video' ? { mode: 'original' } : {}) } as never
  const viewer = kind === 'video' ? new OwnStoryVideo('u1', credentials, () => story, () => {}, { prefix: '__peer-story-video', whole: true, address: () => ({ path, audioPath: null }) })
    : kind === 'photo' ? new OwnStoryPhoto('u1', credentials, () => story, () => {}, { prefix: '__peer-story-photo', address: () => path })
      : new OwnStoryAudio('u1', credentials, () => story, () => {}, { prefix: '__peer-story-photo-audio-sound', address: () => path })
  return { viewer: viewer as { load(request: never): Promise<void>; snapshot: { status: string } | null; close(): Promise<void> }, request }
}
const kinds = [['video', mp4, 'video/mp4'], ['photo', jpeg, 'image/jpeg'], ['audio', m4a, 'audio/mp4']] as const
for (const [kind, bytes, type] of kinds) {
  test(`a story's ${kind} that comes slowly is read to its end, past 45 s`, { timeout: 30000 }, async () => {
    const { viewer, request } = own(kind)
    try { const seen = await read(bytes, type, { storyId: 's1', ownerUid: 'u1' }, 20000, 10, () => viewer.load(request), 400); assert.ok(seen.ended); assert.equal(viewer.snapshot?.status, 'ready') } finally { await viewer.close() }
  })
  test(`a story's ${kind} of which nothing comes any more is given up 30 s later`, { timeout: 30000 }, async () => {
    const { viewer, request } = own(kind)
    try { const seen = await read(bytes, type, { storyId: 's1', ownerUid: 'u1' }, 5000, 2, () => viewer.load(request), 38); assert.ok(seen.ended); assert.equal(viewer.snapshot?.status, 'error') } finally { await viewer.close() }
  })
}
async function channelStory(every: number, parts: number, seconds: number): Promise<{ ended: boolean; error: string }> {
  const now = Date.now(), object = 'stories/channel/ch1/c1.jpg'
  const story = { ownerType: 'channel', ownerId: 'ch1', storyId: 'c1', authorId: 'owner1', collection: 'channel', privacy: 'channel', storyPath: `${documents}/channels/ch1/stories/c1`, source: 'audience', createdAt: now - 1000,
    expiresAt: now + 86400000, caption: '', mediaType: 'image', hasThumbnail: false, audio: 'none', mediaURL: `gs://${storageBucket}/${object}`, thumbnailURL: null, audioURL: null, version: '1:0' } as never
  const stories = new ChannelStories('me', auth(), () => true, () => {}, { feedStories: () => [story], mark: () => undefined, noteRead: () => false, inFeed: () => true, storyDeleted: () => {} } as never)
  stories.setVisible(['ch1'])
  for (let i = 0; i < 50 && !stories.snapshot()?.ch1; i++) await new Promise(resolve => setTimeout(resolve, 5))
  try { return await read(jpeg, 'image/jpeg', { storyId: 'c1', ownerUid: 'owner1' }, every, parts, () => stories.media('ch1', 'c1'), seconds) } finally { stories.close() }
}
test('a channel story\'s file that comes slowly is read to its end, past two minutes; one that stopped is given up 30 s later', { timeout: 30000 }, async () => {
  assert.deepEqual(await channelStory(20000, 10, 400), { ended: true, error: '' })
  const stopped = await channelStory(5000, 2, 38); assert.ok(stopped.ended && stopped.error, stopped.error)
})
