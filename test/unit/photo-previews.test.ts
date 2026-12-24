import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PreviewInterrupted } from '../../src/main/media/preview-interrupted'
import { PhotoPreviews } from '../../src/main/media/photo-previews'
import type { MediaResource } from '../../src/main/media/media-document'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import type { MediaRequest } from '../../src/shared/media'

// The preview path answers Telegram's automatic media download. It must stay silent about anything
// it cannot show, and reading it must never change anything: a publish passes through url().
const credentials = () => ({ signal: new AbortController().signal, authorize: async () => ({ idToken: 'token', appCheckToken: 'check' }) } as unknown as ReadCredentials)
const request: MediaRequest = { requestId: 'r1', messageId: 'm1', version: '1:0', index: 0 }
const resource = (over: Partial<MediaResource['summary']> & { path?: string | null } = {}): MediaResource => ({
  path: over.path === undefined ? 'chat_media/chat1/m1.jpg' : over.path,
  summary: { index: 0, kind: over.kind ?? 'image', name: '사진', available: over.available ?? true, blind: over.blind ?? false }
})

test('a message with no preview held reads as nothing, without asking anyone', () => {
  let asked = 0
  const previews = new PhotoPreviews(credentials(), () => { asked++; return resource() })
  assert.equal(previews.url('chat1', request), null)
  assert.equal(asked, 0, 'reading does not resolve, download or notify')
  previews.close()
})

test('nothing to show: an absent, blind, unavailable or non-image attachment', async () => {
  const cases: (MediaResource | null)[] = [null, resource({ path: null }), resource({ blind: true }), resource({ available: false }), resource({ kind: 'video' }), resource({ kind: 'file' })]
  for (const value of cases) {
    const previews = new PhotoPreviews(credentials(), () => value)
    assert.equal(await previews.load('chat1', request), null)
    assert.equal(previews.url('chat1', request), null)
    previews.close()
  }
})

test('an unknown token is refused, and a closed account serves nothing', async () => {
  const previews = new PhotoPreviews(credentials(), () => resource())
  assert.equal(previews.response('4f843cf9-2bc9-441d-8d9e-fbabccf99ba7', new Request('morse://app/__photo-preview/x')).status, 403)
  assert.equal(previews.response('', new Request('morse://app/__photo-preview/x', { method: 'DELETE' })).status, 403)
  previews.close()
  assert.equal(await previews.load('chat1', request), null, 'a closed account downloads nothing')
  assert.equal(previews.response('4f843cf9-2bc9-441d-8d9e-fbabccf99ba7', new Request('morse://app/__photo-preview/x')).status, 403)
})

// Telegram fetches the small size of a photo whose message carries no stripped thumbnail, whatever
// the automatic download preference says. Morse has only the picture itself, so it is fetched,
// shrunk to a placeholder, and let go. The stubbed nativeImage marks what it shrank; the real
// JPEG encoding belongs to Electron.
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(92, 7)])
function serving(body: Buffer): { fetches: () => number; restore: () => void } {
  const original = globalThis.fetch
  let count = 0
  globalThis.fetch = (async () => { count++; return new Response(new Uint8Array(body), { status: 200, headers: { 'content-length': String(body.length) } }) }) as typeof fetch
  return { fetches: () => count, restore: () => { globalThis.fetch = original } }
}

test('nothing is fetched to make a placeholder', async () => {
  const server = serving(png)
  try {
    const previews = new PhotoPreviews(credentials(), () => resource())
    // The limit for this room holds the picture back, so neither the picture nor a placeholder made
    // from it is fetched: Telegram's small size costs ten kilobytes, and this would cost the whole photo.
    assert.equal(await previews.load('chat1', request, 0), null)
    assert.equal(previews.thumb('chat1', request), null)
    assert.equal(server.fetches(), 0, 'a held back photo costs nothing')
    previews.close()
  } finally { server.restore() }
})

test('two bubbles asking at once share one fetch', async () => {
  const server = serving(png)
  try {
    const previews = new PhotoPreviews(credentials(), () => resource())
    const [first, second] = await Promise.all([previews.load('chat1', request), previews.load('chat1', request)])
    assert.equal(first, second)
    assert.equal(server.fetches(), 1)
    previews.close()
  } finally { server.restore() }
})

test('a picture that was shown leaves its placeholder behind for when its preview is gone', async () => {
  const server = serving(png)
  try {
    const previews = new PhotoPreviews(credentials(), () => resource())
    assert.match(await previews.load('chat1', request) ?? '', /^morse:\/\/app\/__photo-preview\//)
    const thumb = previews.thumb('chat1', request)
    assert.ok(thumb, 'the picture that was fetched to be shown left a placeholder')
    assert.equal(server.fetches(), 1, 'the placeholder came from the picture already here')
    previews.close()
  } finally { server.restore() }
})

test('reading a placeholder asks no one, and what is not a picture leaves none', async () => {
  let asked = 0
  const reading = new PhotoPreviews(credentials(), () => { asked++; return resource() })
  assert.equal(reading.thumb('chat1', request), null)
  assert.equal(asked, 0)
  reading.close()
  const server = serving(Buffer.from('<html>not a picture</html>'))
  try {
    const previews = new PhotoPreviews(credentials(), () => resource())
    assert.equal(await previews.load('chat1', request), null)
    assert.equal(previews.thumb('chat1', request), null)
    previews.close()
  } finally { server.restore() }
})

test('locking or leaving the account forgets every placeholder', async () => {
  const server = serving(png)
  try {
    const previews = new PhotoPreviews(credentials(), () => resource())
    await previews.load('chat1', request)
    assert.ok(previews.thumb('chat1', request))
    previews.clear()
    assert.equal(previews.thumb('chat1', request), null)
    await previews.load('chat1', request)
    previews.close()
    assert.equal(previews.thumb('chat1', request), null)
    assert.equal(await previews.load('chat1', request), null)
  } finally { server.restore() }
})

// Telegram keeps one cache entry up to `Settings::maxDataSize` (an entry's length is three bytes, so
// 16 MiB) and bounds the cache itself by `totalSizeLimit`. A 4 MB cap on one picture refused an
// ordinary phone photograph, and with it went the placeholder: the bubble showed an icon.
test('a photograph larger than four megabytes is shown, not refused', async () => {
  const large = Buffer.concat([png, Buffer.alloc(5 * 1024 * 1024, 3)])
  const server = serving(large)
  try {
    const previews = new PhotoPreviews(credentials(), () => resource())
    const url = await previews.load('chat1', request)
    assert.match(url ?? '', /^morse:\/\/app\/__photo-preview\//)
    assert.equal(previews.url('chat1', request), url)
    assert.ok(previews.thumb('chat1', request), 'its placeholder is kept too')
    assert.equal(previews.response(url!.split('/').pop()!, new Request(url!)).status, 200)
    previews.close()
  } finally { server.restore() }
})

// Data::AutoDownload: the limit kept for the kind of peer decides whether a photo is fetched without
// being asked for. The same picture, asked for by the person, comes with no limit but the preview cap.
test('a photo over the room’s limit is not fetched until it is asked for', async () => {
  const large = Buffer.concat([png, Buffer.alloc(2 * 1024 * 1024, 5)])
  const server = serving(large)
  try {
    const previews = new PhotoPreviews(credentials(), () => resource())
    assert.equal(await previews.load('chat1', request, 1024 * 1024), null, 'over the limit, so it waits')
    assert.equal(previews.url('chat1', request), null)
    assert.equal(previews.thumb('chat1', request), null, 'nothing is kept from a picture that was not read')
    assert.match(await previews.load('chat1', request) ?? '', /^morse:\/\/app\/__photo-preview\//, 'asked for, it is fetched')
    previews.close()
  } finally { server.restore() }
})

// B364 (contract §4-5): a server copy that fills the cell is fetched in place of the original; one that is not there is
// remembered for ten minutes and the original is fetched; a larger one already on this device is used first.
const old = Date.UTC(2026, 10, 8, 12)
const sized = (path = 'chat_media/chat1/m1.jpg'): MediaResource => ({ ...resource({ path }), photo: { longEdge: 1280, createdAt: old - 60_000 } })
const fitted: MediaRequest = { ...request, fit: 300 }
function routed(answer: (url: string) => number): { urls: string[]; restore: () => void } {
  const original = globalThis.fetch, urls: string[] = []
  globalThis.fetch = (async (input: string | URL) => {
    const url = String(input); urls.push(url)
    const status = answer(url)
    return status === 200 ? new Response(new Uint8Array(png), { status, headers: { 'content-length': String(png.length) } }) : new Response(null, { status })
  }) as typeof fetch
  return { urls, restore: () => { globalThis.fetch = original } }
}
function memoryCache(held: Record<string, Buffer> = {}) {
  const written: string[] = []
  return { written, read: async (path: string) => held[path] ? Buffer.from(held[path]) : null, write: (path: string) => { written.push(path) } }
}

test('a cell the m copy covers fetches the m copy, by its own name, and keeps it under that name', async () => {
  const server = routed(() => 200), cache = memoryCache()
  try {
    const previews = new PhotoPreviews(credentials(), () => sized(), cache, { since: async () => old - 86_400_000, now: () => old })
    assert.match(await previews.load('chat1', fitted) ?? '', /^morse:\/\/app\/__photo-preview\//)
    assert.deepEqual(server.urls.map(url => url.split('/o/')[1]), ['chat_media%2Fchat1%2Fm1%40m.jpg?alt=media'])
    assert.deepEqual(cache.written, ['chat_media/chat1/m1@m.jpg'])
    assert.ok(previews.url('chat1', fitted), 'reading finds the copy held')
    previews.close()
  } finally { server.restore() }
})

test('without since, for a fresh message, or with no measured cell: the original', async () => {
  for (const [sizing, ask, photo] of [
    [{ since: async () => null, now: () => old }, fitted, undefined],
    [{ since: async () => old - 86_400_000, now: () => old - 50_000 }, fitted, undefined],
    [{ since: async () => old - 86_400_000, now: () => old }, request, undefined],
    [{ since: async () => old - 86_400_000, now: () => old }, fitted, { longEdge: 300, createdAt: old - 60_000 }],
  ] as const) {
    const server = routed(() => 200)
    try {
      const previews = new PhotoPreviews(credentials(), () => ({ ...sized(), ...(photo ? { photo } : {}) }), null, sizing)
      assert.ok(await previews.load('chat1', ask))
      assert.deepEqual(server.urls.map(url => url.split('/o/')[1]), ['chat_media%2Fchat1%2Fm1.jpg?alt=media'])
      previews.close()
    } finally { server.restore() }
  }
})

test('a copy that is not there (403 or 404) draws the original, and is not asked for again for ten minutes', async () => {
  for (const missing of [403, 404]) {
    const server = routed(url => url.includes('%40') ? missing : 200)
    let now = old
    try {
      const previews = new PhotoPreviews(credentials(), () => sized(), null, { since: async () => old - 86_400_000, now: () => now })
      assert.ok(await previews.load('chat1', fitted), 'the original is drawn')
      assert.deepEqual(server.urls.map(url => url.split('/o/')[1]), ['chat_media%2Fchat1%2Fm1%40m.jpg?alt=media', 'chat_media%2Fchat1%2Fm1.jpg?alt=media'])
      previews.clear(); server.urls.length = 0
      now = old + 9 * 60_000
      assert.ok(await previews.load('chat1', fitted))
      assert.deepEqual(server.urls.map(url => url.split('/o/')[1]), ['chat_media%2Fchat1%2Fm1.jpg?alt=media'], 'remembered: the copy is not asked')
      previews.clear(); server.urls.length = 0
      now = old + 11 * 60_000
      await previews.load('chat1', fitted)
      assert.equal(server.urls[0]?.split('/o/')[1], 'chat_media%2Fchat1%2Fm1%40m.jpg?alt=media', 'after ten minutes it is asked again')
      previews.close()
    } finally { server.restore() }
  }
})

test('another failure of the copy is not remembered as «none»', async () => {
  let fail = true
  const server = routed(url => url.includes('%40') && fail ? 500 : 200)
  try {
    const previews = new PhotoPreviews(credentials(), () => sized(), null, { since: async () => old - 86_400_000, now: () => old })
    await assert.rejects(previews.load('chat1', fitted), PreviewInterrupted)
    fail = false; server.urls.length = 0
    assert.ok(await previews.load('chat1', fitted))
    assert.deepEqual(server.urls.map(url => url.split('/o/')[1]), ['chat_media%2Fchat1%2Fm1%40m.jpg?alt=media'])
    previews.close()
  } finally { server.restore() }
})

test('a larger copy, or the original, already on this device is drawn without asking (§4-5 7)', async () => {
  for (const [held, path] of [['chat_media/chat1/m1@x.jpg', 'x'], ['chat_media/chat1/m1.jpg', 'original']] as const) {
    const server = routed(() => 200)
    try {
      const previews = new PhotoPreviews(credentials(), () => sized(), memoryCache({ [held]: png }), { since: async () => old - 86_400_000, now: () => old })
      assert.ok(await previews.load('chat1', fitted), path)
      assert.equal(server.urls.length, 0, `${path}: nothing fetched`)
      previews.close()
    } finally { server.restore() }
  }
  const server = routed(() => 200)
  try {
    // A smaller copy does not stand in for a larger cell.
    const previews = new PhotoPreviews(credentials(), () => sized(), memoryCache({ 'chat_media/chat1/m1@m.jpg': png }), { since: async () => old - 86_400_000, now: () => old })
    assert.ok(await previews.load('chat1', { ...request, fit: 700 }))
    assert.deepEqual(server.urls.map(url => url.split('/o/')[1]), ['chat_media%2Fchat1%2Fm1%40x.jpg?alt=media'])
    previews.close()
  } finally { server.restore() }
})

test('a larger picture held in memory answers a smaller cell', async () => {
  const server = routed(() => 200)
  try {
    const previews = new PhotoPreviews(credentials(), () => sized(), null, { since: async () => old - 86_400_000, now: () => old })
    const large = await previews.load('chat1', request)
    assert.equal(await previews.load('chat1', fitted), large)
    assert.equal(server.urls.length, 1)
    previews.close()
  } finally { server.restore() }
})
