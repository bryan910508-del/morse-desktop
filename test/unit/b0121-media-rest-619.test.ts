import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mock, test } from 'node:test'
import './no-line'
import type { ChatMessage } from '../../src/shared/model'
import { ChannelImages } from '../../src/main/accounts/channel-images'
import { ChannelPostMediaSession } from '../../src/main/accounts/channel-post-media'
import { ChannelPostPictures } from '../../src/main/accounts/channel-post-pictures'
import { type MediaCache, registerMediaCache } from '../../src/main/accounts/media-cache'
import { OwnStoryPhoto } from '../../src/main/accounts/own-story-photo'
import { PeerStoryPhotoAudio } from '../../src/main/accounts/peer-story-media'
import { forgetImages } from '../../src/main/accounts/userpic-images'
import type { MediaResource } from '../../src/main/media/media-document'
import { MediaSession } from '../../src/main/media/media-session'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import { documents } from '../../src/main/network/firestore-values'
import { reachability } from '../../src/main/network/reachability'
import { storyMediaLife } from '../../src/main/network/story-clock'
import { earlyPicture, pictureDrawn, pictureGone, pictureKey } from '../../src/renderer/src/media/drawn-pictures'
import { videoLineLost } from '../../src/renderer/src/media/video-error'

// #619, the rest of the sweep (reports/desktop/2026-12-23-media-sweep-619.md S9 · S10 · S14 · S16 · S18 · S20 · S21 · S22): what was shown and went,
// or did not come though nothing refused it. No test asks a network: the line here is a function that fails or answers.
const png = (side: number): Buffer => { const out = Buffer.alloc(64, 7); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(out); out.writeUInt32BE(side, 16); out.writeUInt32BE(side, 20); return out }
const settle = (milliseconds = 10) => new Promise(resolve => setTimeout(resolve, milliseconds))
const text = (path: string): string => readFileSync(path, 'utf8')
type Authorize = (signal: AbortSignal) => Promise<{ idToken: string; appCheckToken: string }>
const signedIn: Authorize = async () => ({ idToken: 'token', appCheckToken: 'check' })
const account = (authorize: Authorize = signedIn): ReadCredentials => ({ signal: new AbortController().signal, authorize }) as unknown as ReadCredentials
async function online(answer: () => Response, run: () => Promise<void>): Promise<void> { const net = globalThis.fetch; globalThis.fetch = (async () => answer()) as typeof fetch; try { await run() } finally { globalThis.fetch = net } }

test('#619 S14: the next picture chosen opens at once though a channel video had not begun', async () => {
  // The grant for the video never answers: only its own end lets it go.
  const credentials = account(() => new Promise(() => {}))
  registerMediaCache(credentials, { read: async (path: string) => path.endsWith('.jpg') ? png(40) : null, write: () => {} } as unknown as MediaCache)
  const media = new ChannelPostMediaSession(credentials, request => request.presentation === 'video' ? 'channel_videos/ch1/v.mp4' : 'channel_posts/ch1/p.jpg', () => {})
  const ask = (selectionId: string, presentation: 'image' | 'video') => ({ requestId: 'r1', channelId: 'ch1', postId: 'p1', revision: 'a'.repeat(64), index: 0, selectionId, presentation })
  const first = media.load(ask('s1', 'video')); await settle()
  assert.equal(media.snapshot?.status, 'loading')
  await media.load(ask('s2', 'image'))
  assert.deepEqual([media.snapshot?.selectionId, media.snapshot?.status], ['s2', 'ready'])
  assert.equal(await Promise.race([first.then(() => 'left'), settle(500).then(() => 'waiting')]), 'left', 'the one before is given up, not waited for')
  assert.equal(media.snapshot?.selectionId, 's2'); media.clear()
})

test('#619 S16: a place that grew gets the larger copy, and keeps the one it has until then; it never goes back to a smaller', async () => {
  forgetImages()
  const credentials = account(), asked: string[] = []; let go: Promise<unknown> = Promise.resolve(), need = 300
  registerMediaCache(credentials, { read: async (path: string) => { asked.push(path); await go; return png(path.includes('@m') ? 320 : path.includes('@x') ? 800 : 1600) }, write: () => {} } as unknown as MediaCache)
  const pictures = new ChannelPostPictures(credentials, () => ({ path: 'channel_posts/ch1/p.jpg', video: false, postId: 'p', blur: '', width: 1600, height: 1600, sizing: { need, longEdge: 1600, createdAt: Date.now() - 86_400_000 } }),
    () => {}, '__channel-home-image', async () => 0), key = 'ch1/p'
  pictures.setWanted([key]); await settle()
  const small = pictures.snapshot(key)!; assert.deepEqual([small.status, small.width], ['ready', 320])
  let open = (): void => {}; go = new Promise<void>(done => { open = done }); need = 1000; pictures.setWanted([key]); await settle()
  assert.deepEqual([pictures.snapshot(key)?.status, pictures.snapshot(key)?.url], ['ready', small.url], 'drawn meanwhile')
  open(); await settle()
  const large = pictures.snapshot(key)!; assert.equal(large.width, 1600); assert.notEqual(large.url, small.url, 'the window reads it anew')
  const route = '/__channel-home-image/', served = await pictures.response(new URL(large.url!).pathname.slice(route.length), new Request(large.url!))
  assert.equal(served.status, 200); assert.equal(new URL(large.url!).search, '', 'main refuses an address with a query')
  need = 300; asked.length = 0; pictures.setWanted([key]); await settle(); assert.deepEqual([pictures.snapshot(key)?.width, asked], [1600, []])
  // #638: its channel left and opened again, also after the memory let the picture go — the same address, or the window draws it anew.
  pictures.setWanted([]); pictures.setWanted([key]); assert.equal(pictures.snapshot(key)?.url, large.url)
  need = 1000; pictures.setWanted([]); forgetImages(); pictures.setWanted([key]); await settle(); assert.deepEqual([pictures.snapshot(key)?.width, pictures.snapshot(key)?.url], [1600, large.url])
  pictures.close()
})

test('#619 S20: a channel\'s picture whose line dropped waits for it, and comes at once when it is back; one the server refused does not', async () => {
  forgetImages()
  let line = false, status = 200
  const photo = (id: string) => ({ name: `${documents}/channels/${id}`, fields: { photoURL: { stringValue: `gs://talky-a38c3.firebasestorage.app/channel_photos/${id}/p.jpg` } } })
  await online(() => { if (!line) throw new TypeError('fetch failed'); return new Response(status === 200 ? new Uint8Array(png(40)) : null, { status }) }, async () => {
    const images = new ChannelImages(account(), id => photo(id) as never, () => {})
    images.setVisible(['a']); await settle()
    assert.equal(images.snapshot('a')?.status, 'loading', 'not «failed»: it is still to come')
    line = true; reachability.returned('test'); await settle()
    assert.equal(images.snapshot('a')?.status, 'ready')
    status = 404; images.setVisible(['b']); await settle(); assert.equal(images.snapshot('b')?.status, 'error')
    images.close()
  })
  for (const file of ['group-photo', 'profile-photo']) assert.match(text(`src/main/accounts/${file}.ts`), /this\.display \? throughDrops\(\(\) => this\.download\(/, file)
})

const story = (expires: number, audio: 'none' | 'attached' = 'none') => ({ id: 's1', version: '1:0', mediaType: 'image', audio, privacy: 'everyone', hasThumbnail: true, expires: { seconds: Math.floor(expires / 1000), nanoseconds: 0, id: 's1' } })
test('#619 S21: a story\'s picture stays while a reply is written, to the story\'s own end', async () => {
  const end = Date.now() + 3_600_000
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const held = { take: () => ({ bytes: png(40), mime: 'image/png', audioBytes: null, audioMime: '' }), keep: () => {} }
    const photo = new OwnStoryPhoto('peer', account(), () => story(end) as never, () => {}, { prefix: '__peer-story-photo', cache: held as never, address: () => 'stories/peer/s1.jpg' })
    await photo.load({ requestId: 'r1', storyId: 's1', version: '1:0', selectionId: 'x', presentation: 'image' } as never)
    assert.equal(photo.snapshot?.status, 'ready')
    mock.timers.tick(10 * 60_000); assert.equal(photo.snapshot?.status, 'ready', 'ten minutes on')
    mock.timers.tick(3_600_000); assert.equal(photo.snapshot, null, 'the story ended')
  } finally { mock.timers.reset() }
  assert.equal(storyMediaLife(5000, 1000), 4000); assert.equal(storyMediaLife(Date.now() * 2, 0), 86_400_000, 'no more than a timer counts')
})

test('#619 S22: a story of a picture with sound that could not be read says so to its viewer', async () => {
  const pair = new PeerStoryPhotoAudio('me', account(async () => { throw new Error('refused') }), () => ({ ownerId: 'peer', storyPath: 'x', story: story(Date.now() + 3_600_000, 'attached'), image: 'stories/peer/i.jpg', audio: 'stories/peer/a.m4a', poster: null }) as never, () => {})
  const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
  await assert.rejects(pair.open({ requestId: id(1), storyId: 's1', version: '1:0', selectionId: id(2) }), /스토리를 불러오지 못했어요/)
  await pair.close()
  const viewer = text('src/renderer/src/stories/story-viewer.tsx'), channel = text('src/renderer/src/channels/channel-stories.tsx')
  for (const file of [viewer, channel]) { assert.match(file, /useLineBack\(Boolean\((problem|error)\)/); assert.match(file, /<StoryProblem text=/); assert.match(file, /useStoryProblem\(/) }
})

test('#619 S22: a photo opened while the line drops for a moment opens; one the server refused is said at once', async () => {
  const resource: MediaResource = { path: 'chat_media/c1/m1.png', summary: { index: 0, kind: 'image', name: '사진', available: true, blind: false } }
  let tries = 0, status = 200
  await online(() => { if (++tries === 1) throw new TypeError('fetch failed'); return new Response(status === 200 ? new Uint8Array(png(40)) : null, { status }) }, async () => {
    const media = new MediaSession(account(), () => resource, () => {}), ask = (requestId: string) => ({ requestId, messageId: 'm1', version: '1:0', index: 0 })
    assert.equal((await media.open('c1', ask('r1'))).presentation, 'image'); assert.equal(tries, 2)
    status = 404; tries = 1; await assert.rejects(media.open('c1', ask('r2'))); assert.equal(tries, 2, 'asked once')
    await media.close()
  })
})

test('#619 S9: what plays goes on when its message changes or leaves the window of the chat', () => {
  const session = text('src/main/accounts/session.ts'), open = session.slice(session.indexOf('  async openMedia(chatId'), session.indexOf('  closeMedia(requestId'))
  assert.match(session, /this\.media = new MediaSession\(credentials, \(chatId, request\) => this\.mediaResourceFor\(chatId, request\) \?\? this\.mediaResourceNow\(chatId, request\)/)
  assert.match(open, /this\.selected\.mediaResource\(request\) \? this\.selected\.mediaDocument\(request\.messageId\) : null/)
  assert.match(open, /await this\.viewed\.hold\(chatId, request\.messageId, known \?\? /)
})

test('#619 S10: a video its line stopped says so, and goes on from where it stood', () => {
  assert.equal(videoLineLost(2, true), true); assert.equal(videoLineLost(4, false), true); assert.equal(videoLineLost(3, true), false); assert.equal(videoLineLost(4, true), false)
  for (const file of ['src/renderer/src/media/media-viewer.tsx', 'src/renderer/src/channels/channel-media-viewer.tsx']) {
    assert.match(text(file), /videoLineLost\(\w+(\.currentTarget)?\.error\?\.code, lineReady\)/, file); assert.match(text(file), /event\.currentTarget\.currentTime = kept\.at/, file); assert.match(text(file), /useLineBack\(/, file)
  }
})

test('#619 S18: the viewer opens on the picture the chat has, else on its small one; never on a one-time picture', () => {
  // A JPEG that says its size (80 × 45) in its frame header: one that does not is never drawn (inlineJpegFits).
  const thumb = '/9j/wAALCAAtAFABAREA/9oACAEBAAA/AP/Z', message = (over: Partial<NonNullable<ChatMessage['attachments']>[number]> = {}): ChatMessage => ({ id: 'm1', attachments: [{ index: 0, kind: 'image', name: '사진', available: true, blind: false, ...over }],
    mediaMetadata: { thumbData: thumb, mediaWidthPx: 1920, mediaHeightPx: 1080 } }) as unknown as ChatMessage, key = pictureKey('a', 'c', 'm1', 0), url = 'morse://app/__photo-preview/x'
  const size = { width: 1920, height: 1080 }
  assert.deepEqual(earlyPicture(key, message(), 0), { src: `data:image/jpeg;base64,${thumb}`, blurred: true, size })
  pictureDrawn(key, url); assert.deepEqual(earlyPicture(key, message(), 0), { src: url, blurred: false, size })
  assert.equal(earlyPicture(key, message({ blind: true }), 0), null); assert.equal(earlyPicture(key, message({ kind: 'video' }), 0), null)
  pictureGone(key, 'morse://app/__photo-preview/older'); assert.equal(earlyPicture(key, message(), 0)?.src, url); pictureGone(key, url); assert.equal(earlyPicture(key, message(), 0)?.blurred, true)
  pictureDrawn(key, url); for (let i = 0; i < 60; i++) pictureDrawn(pictureKey('a', 'c', `n${i}`, 0), url); assert.equal(earlyPicture(key, message(), 0)?.blurred, true, 'only the last ones are kept')
  const viewer = text('src/renderer/src/media/media-viewer.tsx')
  assert.match(viewer, /for \(const beside of \[slots\[position \+ 1\], slots\[position - 1\], slots\[position \+ 2\]\]\)/); assert.match(viewer, /if \(!photoHere \|\| saver\) return/)
})
