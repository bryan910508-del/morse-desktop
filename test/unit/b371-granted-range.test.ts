import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { grantedRange, grantReuseMs } from '../../src/main/network/granted-range'
import { MediaGone } from '../../src/main/network/granted-storage-read'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'
import { storageBucket } from '../../src/main/media/media-document'
import { partBytes, RangedVideo, RangedVideoFailure } from '../../src/main/media/ranged-video'
import { downloading, sharedDownload } from '../../src/main/media/shared-downloads'
import { FirestoreReader, type ReadCredentials } from '../../src/main/network/firestore-rpc'

// B371 2판 (contracts/B371-video-range-download.md §7-6): a channel post's or a story's video read by ranges through
// authorizeMorseMediaRead — one grant for the parts asked within ≈50 s of it, a new one after that or after a 403.
const path = 'channel_videos/ch1/v1.mp4'
const video = Buffer.alloc(3 * partBytes + 1000, 7)
video.writeUInt32BE(32, 0); video.write('ftyp', 4, 'latin1'); video.write('isom', 8, 'latin1')
const md5 = createHash('md5').update(video).digest('base64')
const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 60000 }) } as unknown as ReadCredentials
const check = { label: 'Channel media', custom: { postId: 'p1' }, contentTypes: ['video/mp4', 'video/quicktime'] }
function server(options: { headers?: Record<string, string | null>; refuseOnce?: boolean; missing?: boolean; deny?: boolean; grantDrops?: number; grantRefuses?: string; rangeDrops?: number } = {}) {
  const original = globalThis.fetch, log: string[] = []
  let refused = false
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('authorizeMorseMediaRead')) {
      if (options.grantDrops) { options.grantDrops--; log.push('grant-dropped'); throw new TypeError('fetch failed') }
      if (options.grantRefuses) { log.push('grant-refused'); return new Response(JSON.stringify({ error: { status: options.grantRefuses, message: 'no' } }), { status: 403 }) }
      log.push('grant')
      return new Response(JSON.stringify({ result: { ok: !options.deny, resourceURL: `gs://${storageBucket}/${path}` } }), { status: 200 })
    }
    const range = new Headers(init?.headers).get('range') ?? ''
    if (options.rangeDrops) { options.rangeDrops--; log.push('range-dropped'); throw new TypeError('fetch failed') }
    log.push(range)
    if (options.missing) return new Response('gone', { status: 404 })
    if (options.refuseOnce && !refused) { refused = true; return new Response('expired', { status: 403 }) }
    const m = /^bytes=(\d+)-(\d+)$/.exec(range)!, start = Number(m[1]), end = Math.min(Number(m[2]), video.length - 1)
    const headers = Object.fromEntries(Object.entries({ 'content-type': 'video/mp4', 'content-range': `bytes ${start}-${end}/${video.length}`, 'x-goog-generation': '42',
      'x-goog-hash': `crc32c=AAAAAA==,md5=${md5}`, 'x-goog-meta-postId': 'p1', ...options.headers }).filter((entry): entry is [string, string] => entry[1] !== null))
    return new Response(new Uint8Array(video.subarray(start, end + 1)), { status: 206, headers })
  }) as typeof fetch
  return { log, restore: () => { globalThis.fetch = original } }
}
const signal = () => new AbortController().signal

test('one grant serves the parts asked within 50 s; a part asked later asks for a new one', async () => {
  const net = server()
  let clock = 0
  try {
    const fetch = grantedRange(auth, path, check, () => clock)
    const first = await fetch(0, partBytes - 1, signal())
    assert.equal(first.status, 206); assert.equal(first.total, video.length); assert.equal(first.version, '42'); assert.equal(first.digest, md5)
    clock = grantReuseMs - 1; await fetch(partBytes, 2 * partBytes - 1, signal())
    assert.equal(net.log.filter(entry => entry === 'grant').length, 1)
    clock = grantReuseMs + 1; await fetch(2 * partBytes, 3 * partBytes - 1, signal())
    assert.equal(net.log.filter(entry => entry === 'grant').length, 2)
  } finally { net.restore() }
})

test('a 403 asks for a fresh grant and the same range once more', async () => {
  const net = server({ refuseOnce: true })
  try {
    const answer = await grantedRange(auth, path, check)(0, partBytes - 1, signal())
    assert.equal(answer.status, 206)
    assert.deepEqual(net.log, ['grant', `bytes=0-${partBytes - 1}`, 'grant', `bytes=0-${partBytes - 1}`])
  } finally { net.restore() }
})

test('a missing object is gone; another post\'s object or a refused grant is not read', async () => {
  let net = server({ missing: true })
  try { await assert.rejects(grantedRange(auth, path, check)(0, partBytes - 1, signal()), MediaGone) } finally { net.restore() }
  net = server({ headers: { 'x-goog-meta-postId': 'p2' } })
  try { await assert.rejects(grantedRange(auth, path, check)(0, partBytes - 1, signal()), /metadata mismatch/) } finally { net.restore() }
  net = server({ deny: true })
  try { await assert.rejects(grantedRange(auth, path, check)(0, partBytes - 1, signal()), /authorization denied/) } finally { net.restore() }
})

test('a first answer that does not describe the object fully means the whole read', async () => {
  for (const missing of ['x-goog-meta-postId', 'x-goog-generation', 'content-type']) {
    const net = server({ headers: { [missing]: null } })
    try {
      const answer = await grantedRange(auth, path, check)(0, partBytes - 1, signal())
      assert.equal(answer.status, 200, missing)
      const ranged = new RangedVideo({}, path, grantedRange(auth, path, check), null, () => {})
      assert.equal(await ranged.start(), 'whole', missing)
      ranged.close()
    } finally { net.restore() }
  }
})

test('the whole object is checked against its md5 once every part is here', async () => {
  let net = server()
  try {
    const ranged = new RangedVideo({}, path, grantedRange(auth, path, check), null, () => {})
    assert.equal(await ranged.start(), 'stream')
    assert.ok((await ranged.finish()).equals(video))
    ranged.close()
  } finally { net.restore() }
  net = server({ headers: { 'x-goog-hash': `md5=${'A'.repeat(22)}==` } })
  try {
    const ranged = new RangedVideo({}, path, grantedRange(auth, path, check), null, () => {})
    await ranged.start()
    await assert.rejects(ranged.finish(), RangedVideoFailure)
    ranged.close()
  } finally { net.restore() }
})

test('a viewer can tell that the same story video is being preloaded whole right now', async () => {
  const account = {}
  let finish!: (bytes: Buffer) => void
  const preload = sharedDownload(account, 'k', { maxBytes: 10, over: () => false, error: () => new Error('x') }, signal(), () => {}, () => {},
    () => new Promise<Buffer>(resolve => { finish = resolve }))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(downloading(account, 'k'), true)
  finish(Buffer.from('v'))
  await preload
  assert.equal(downloading(account, 'k'), false)
})

test('the channel and story viewers stream, the preloader reads whole, and a channel video read whole stops on a stall', () => {
  const channel = readFileSync('src/main/accounts/channel-post-media.ts', 'utf8'), story = readFileSync('src/main/accounts/own-story-video.ts', 'utf8')
  const peer = readFileSync('src/main/accounts/peer-story-media.ts', 'utf8'), network = readFileSync('src/main/network/own-story-video.ts', 'utf8')
  assert.match(channel, /idleTimeout\(mediaIdleMs/)
  assert.match(channel, /idle \? idle\.signal : AbortSignal\.timeout\(45000\)/)
  assert.match(channel, /new RangedVideo\(this\.auth, media\.path, grantedRange\(/)
  assert.match(story, /!stored && !this\.options\?\.whole && pathIn\(path\)\.startsWith\(`stories\/user\/\$\{this\.uid\}\/`\) && !downloading\(/)
  assert.match(peer, /, \(\) => \{\}, true\)\n    return viewer\.load\(request\)/)
  assert.match(network, /sharedDownload\(auth, storyVideoKey\(path, storyId\)/)
})

// B371 2판: a channel story's video plays while it downloads, through the same grantedRange path.
test('a channel story video is answered from Storage ranges, not read whole first', async t => {
  const { ChannelStories } = await import('../../src/main/accounts/channel-stories')
  const { documents } = await import('../../src/main/network/firestore-values')
  const now = Date.now(), storyPath = `${documents}/channels/ch1/stories/c1`, object = 'stories/channel/ch1/c1.mp4'
  const story = { ownerType: 'channel', ownerId: 'ch1', storyId: 'c1', authorId: 'owner1', collection: 'channel', privacy: 'channel', storyPath, source: 'audience',
    createdAt: now - 1000, expiresAt: now + 86400000, caption: '', mediaType: 'video', hasThumbnail: false, audio: 'none',
    mediaURL: `gs://${storageBucket}/${object}`, thumbnailURL: null, audioURL: null, version: '1:0' } as never
  const feed = { feedStories: () => [story], mark: () => undefined, noteRead: () => false, inFeed: () => true, storyDeleted: () => {} }
  const stories = new ChannelStories('me', auth, () => true, () => {}, feed as never)
  // The channel's stories and their numbers are asked of nobody: this story comes from the feed.
  for (const ask of ['query', 'getDocument'] as const) t.mock.method(FirestoreReader.prototype, ask, async () => { throw new Error('no line') })
  stories.setVisible(['ch1'])
  for (let i = 0; i < 50 && !stories.snapshot()?.ch1; i++) await new Promise(resolve => setTimeout(resolve, 5))
  const original = globalThis.fetch, log: string[] = []
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('authorizeMorseMediaRead')) { log.push('grant'); return new Response(JSON.stringify({ result: { ok: true, resourceURL: `gs://${storageBucket}/${object}` } }), { status: 200 }) }
    if (url.includes('Reaction') || url.includes(':runQuery') || url.includes('documents')) return new Response('{}', { status: 404 })
    const range = new Headers(init?.headers).get('range') ?? 'whole'
    log.push(range)
    const m = /^bytes=(\d+)-(\d+)$/.exec(range)
    if (!m) return new Response(new Uint8Array(video), { status: 200, headers: { 'content-type': 'video/mp4' } })
    const start = Number(m[1]), end = Math.min(Number(m[2]), video.length - 1)
    return new Response(new Uint8Array(video.subarray(start, end + 1)), { status: 206, headers: { 'content-type': 'video/mp4', 'content-range': `bytes ${start}-${end}/${video.length}`,
      'x-goog-generation': '42', 'x-goog-hash': `md5=${md5}`, 'x-goog-meta-storyId': 'c1', 'x-goog-meta-ownerUid': 'owner1' } })
  }) as typeof fetch
  try {
    const media = await stories.media('ch1', 'c1')
    const key = media.url.split('/').pop()!
    const answer = stories.response(key, new Request(media.url, { headers: { Range: `bytes=${partBytes}-${partBytes + 99}` } }))
    assert.equal(answer.status, 206)
    assert.ok(Buffer.from(await answer.arrayBuffer()).equals(video.subarray(partBytes, partBytes + 100)))
    assert.ok(!log.includes('whole'), 'never read whole')
    assert.ok(log.every(entry => entry === 'grant' || /^bytes=\d+-\d+$/.test(entry)))
  } finally { globalThis.fetch = original; stories.close() }
})

// Three apps alike (review 11-09 09:5x): a grant renewed while the line drops does not stop a long channel video.
test('a dropped grant call or range read is asked again after a pause; a refusal ends it at once', async () => {
  const quick = [5, 5, 5]
  let net = server({ grantDrops: 1 })
  try {
    const answer = await grantedRange(auth, path, check, undefined, quick)(0, partBytes - 1, signal())
    assert.equal(answer.status, 206)
    assert.deepEqual(net.log, ['grant-dropped', 'grant', `bytes=0-${partBytes - 1}`])
  } finally { net.restore() }
  net = server({ rangeDrops: 2 })
  try {
    assert.equal((await grantedRange(auth, path, check, undefined, quick)(0, partBytes - 1, signal())).status, 206)
    assert.deepEqual(net.log.filter(entry => entry !== 'grant'), ['range-dropped', 'range-dropped', `bytes=0-${partBytes - 1}`])
  } finally { net.restore() }
  net = server({ grantRefuses: 'PERMISSION_DENIED' })
  try {
    await assert.rejects(grantedRange(auth, path, check, undefined, quick)(0, partBytes - 1, signal()), MorseCallableFailure)
    assert.deepEqual(net.log, ['grant-refused'])
  } finally { net.restore() }
  net = server({ rangeDrops: 10 })
  try {
    await assert.rejects(grantedRange(auth, path, check, undefined, quick)(0, partBytes - 1, signal()), TypeError)
    assert.equal(net.log.filter(entry => entry === 'range-dropped').length, 4, 'the first try and three more')
  } finally { net.restore() }
})
