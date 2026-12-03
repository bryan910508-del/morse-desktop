import assert from 'node:assert/strict'
import { test } from 'node:test'
import { channelFeedNeed, channelFeedView, coverEdge, gridSlack, photoSizeFreshMs, photoSizePath, photoSizesFrom, pickPhotoSize, type PhotoSizeFacts } from '../../src/shared/photo-sizes'

// B364 contract §4-6: the copy names and URL names, the same table in all three apps.
// The server's SOURCE folders, all four (chat_media · inquiry_files · inquiry_media · channel_posts).
test('the copy names follow the server table, and the URL name encodes @ as %40', () => {
  const rows: [string, string, string, string][] = [
    ['chat_media/c1/m1.jpg', 'chat_media/c1/m1@m.jpg', 'chat_media/c1/m1@x.jpg', 'chat_media%2Fc1%2Fm1%40m.jpg'],
    ['chat_media/c1/m1_2.jpg', 'chat_media/c1/m1_2@m.jpg', 'chat_media/c1/m1_2@x.jpg', 'chat_media%2Fc1%2Fm1_2%40m.jpg'],
    ['inquiry_files/q1/m1.jpg', 'inquiry_files/q1/m1@m.jpg', 'inquiry_files/q1/m1@x.jpg', 'inquiry_files%2Fq1%2Fm1%40m.jpg'],
    ['inquiry_files/q1/m1.png', 'inquiry_files/q1/m1@m.jpg', 'inquiry_files/q1/m1@x.jpg', 'inquiry_files%2Fq1%2Fm1%40m.jpg'],
    ['inquiry_media/q1/m1.jpg', 'inquiry_media/q1/m1@m.jpg', 'inquiry_media/q1/m1@x.jpg', 'inquiry_media%2Fq1%2Fm1%40m.jpg'],
    ['channel_posts/ch1/9f-a.webp', 'channel_posts/ch1/9f-a@m.jpg', 'channel_posts/ch1/9f-a@x.jpg', 'channel_posts%2Fch1%2F9f-a%40m.jpg'],
  ]
  for (const [original, m, x, url] of rows) {
    assert.equal(photoSizePath(original, 'm'), m)
    assert.equal(photoSizePath(original, 'x'), x)
    assert.equal(encodeURIComponent(photoSizePath(original, 'm')!), url)
  }
  assert.equal(encodeURIComponent(photoSizePath('chat_media/c1/m1_2.jpg', 'x')!), 'chat_media%2Fc1%2Fm1_2%40x.jpg')
})

test('no copy is made of these: e2e, gif, heic, the old 480 preview, files, stories, avatars, a copy itself', () => {
  for (const path of ['chat_media/c1/m1.e2e', 'chat_media/c1/m1.gif', 'chat_media/c1/m1.heic', 'channel_posts/ch1/a_p480.jpg',
    'chat_files/c1/m1.jpg', 'stories/u1/s1.jpg', 'profile_images/u1.jpg', 'chat_media/c1/m1@m.jpg', 'chat_media/c1/noext', 'chat_media/c1/.jpg']) {
    assert.equal(photoSizePath(path, 'm'), null, path)
    assert.equal(photoSizePath(path, 'x'), null, path)
  }
})

const now = Date.UTC(2026, 10, 8, 12)
const facts = (over: Partial<PhotoSizeFacts> = {}): PhotoSizeFacts =>
  ({ path: 'chat_media/c1/m1.jpg', need: 300, longEdge: 1280, createdAt: now - 60_000, since: now - 86_400_000, now, ...over })

test('the smallest copy that covers the cell, else the original (§4-5 5)', () => {
  assert.equal(pickPhotoSize(facts({ need: 300 })), 'm')
  assert.equal(pickPhotoSize(facts({ need: 320 })), 'm')
  assert.equal(pickPhotoSize(facts({ need: 321 })), 'x')
  assert.equal(pickPhotoSize(facts({ need: 800 })), 'x')
  assert.equal(pickPhotoSize(facts({ need: 801 })), null)
  assert.equal(pickPhotoSize(facts({ need: 0 })), null, 'an unmeasured cell takes the original')
})

test('a grid cell takes a copy a little under its size (slack 1.2), a bubble does not', () => {
  assert.equal(pickPhotoSize(facts({ need: 380 })), 'x')
  assert.equal(pickPhotoSize(facts({ need: 380, grid: true })), 'm')
  assert.equal(pickPhotoSize(facts({ need: Math.floor(320 * gridSlack) + 1, grid: true })), 'x')
  assert.equal(pickPhotoSize(facts({ need: 960, grid: true })), 'x')
  assert.equal(pickPhotoSize(facts({ need: 961, grid: true })), null)
})

test('an original this small has no such copy (§4-5 3); an unknown size still tries', () => {
  assert.equal(pickPhotoSize(facts({ need: 100, longEdge: 320 })), null, 'not m, and x would be the original again')
  assert.equal(pickPhotoSize(facts({ need: 100, longEdge: 500 })), 'm')
  assert.equal(pickPhotoSize(facts({ need: 400, longEdge: 500 })), null, 'x is not made of a picture up to 800')
  assert.equal(pickPhotoSize(facts({ need: 400, longEdge: 801 })), 'x')
  assert.equal(pickPhotoSize(facts({ need: 100, longEdge: 800 })), 'm')
  assert.equal(pickPhotoSize(facts({ need: 500, longEdge: 800 })), null)
  assert.equal(pickPhotoSize(facts({ need: 100, longEdge: null })), 'm')
})

test('before since, while fresh, or without since: the original (§4-5 1 · 4)', () => {
  assert.equal(pickPhotoSize(facts({ since: null })), null, 'app_config/photo_sizes could not be read')
  assert.equal(pickPhotoSize(facts({ createdAt: null })), null)
  assert.equal(pickPhotoSize(facts({ since: now - 30_000, createdAt: now - 40_000 })), null)
  assert.equal(pickPhotoSize(facts({ createdAt: now - photoSizeFreshMs + 1 })), null)
  assert.equal(pickPhotoSize(facts({ createdAt: now - photoSizeFreshMs })), 'm')
  assert.equal(pickPhotoSize(facts({ path: 'chat_media/c1/m1.gif' })), null)
})

test('what may stand in for a size: itself, then larger, then the original (§4-5 7)', () => {
  assert.deepEqual(photoSizesFrom('m'), ['m', 'x', null])
  assert.deepEqual(photoSizesFrom('x'), ['x', null])
  assert.deepEqual(photoSizesFrom(null), [null])
})

test('the cell size is the aspect-fill long side in device pixels', () => {
  assert.equal(coverEdge(200, 200, 2, 2), 800, 'a wide picture in a square cell is cropped at its sides')
  assert.equal(coverEdge(200, 200, 0.5, 1), 400)
  assert.equal(coverEdge(300, 200, 1.5, 2), 600)
  assert.equal(coverEdge(200, 100, null, 2), 400, 'no ratio: the cell itself')
  assert.equal(coverEdge(0, 100, 1, 2), 0)
})

test('the channel feed: full width, between 3:4 and 1.91:1, at most 520 high', () => {
  assert.equal(channelFeedNeed({ width: 400, scale: 2 }, 1080, 1350), 1000)
  assert.equal(channelFeedNeed({ width: 400, scale: 1 }, 1080, 1350), 500)
  assert.equal(channelFeedNeed({ width: 400, scale: 1 }, 1000, 2000), 800, 'a tall picture fills the width of a 3:4 place capped at 520')
  assert.equal(channelFeedNeed({ width: 600, scale: 1 }, 1920, 1080), 600)
  assert.deepEqual(channelFeedView({ width: 400, scale: 2 }), { width: 400, scale: 2 })
  for (const bad of [null, {}, { width: 0, scale: 2 }, { width: 400, scale: 0 }, { width: Number.NaN, scale: 1 }, { width: '400', scale: 1 }, { width: 9000, scale: 1 }])
    assert.equal(channelFeedView(bad), null)
})

test('the window’s cell size reaches main only as a positive whole number, and grid only as true', async () => {
  const { mediaRequest } = await import('../../src/shared/media')
  const base = { requestId: 'r1', messageId: 'm1', version: '1:0', index: 0 }
  assert.deepEqual(mediaRequest({ ...base, fit: 299.2, grid: true }), { ...base, fit: 300, grid: true })
  assert.deepEqual(mediaRequest({ ...base, fit: 1e9 }), { ...base, fit: 16384 })
  for (const fit of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, '300', null]) assert.deepEqual(mediaRequest({ ...base, fit, grid: 'yes' }), base)
})

test('a photo message says its long side and when it was made; an album photo its own', async () => {
  const { mediaResources } = await import('../../src/main/media/media-document')
  const at = { timestampValue: { seconds: '1762600000', nanos: 5_000_000 } }
  const one = mediaResources({ name: 'projects/p/databases/(default)/documents/chats/c1/messages/m1', fields: {
    type: { stringValue: 'image' }, mediaUrl: { stringValue: 'gs://talky-a38c3.firebasestorage.app/chat_media/c1/m1.jpg' },
    mediaWidthPx: { integerValue: '1280' }, mediaHeightPx: { integerValue: '960' }, createdAt: at } } as never, 'c1', 'image', false)
  assert.deepEqual(one[0]?.photo, { longEdge: 1280, createdAt: 1762600000005 })
  const album = mediaResources({ name: 'projects/p/databases/(default)/documents/chats/c1/messages/m2', fields: {
    type: { stringValue: 'image' }, mediaKeys: { arrayValue: { values: [
      { stringValue: 'gs://talky-a38c3.firebasestorage.app/chat_media/c1/m2_0.jpg' }, { stringValue: 'gs://talky-a38c3.firebasestorage.app/chat_media/c1/m2_1.jpg' }] } },
    imageWidthsPx: { arrayValue: { values: [{ integerValue: '600' }, { integerValue: '2000' }] } },
    imageHeightsPx: { arrayValue: { values: [{ integerValue: '900' }, { integerValue: '1000' }] } }, createdAt: at } } as never, 'c1', 'image', false)
  assert.deepEqual(album.map(item => item.path), ['chat_media/c1/m2_0.jpg', 'chat_media/c1/m2_1.jpg'])
  assert.deepEqual(album.map(item => item.photo), [{ longEdge: 900, createdAt: 1762600000005 }, { longEdge: 2000, createdAt: 1762600000005 }])
})
