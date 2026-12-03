import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { storageBucket } from '../../src/main/media/media-document'
import { ChannelPostPictures } from '../../src/main/accounts/channel-post-pictures'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'

// Review 11-30 01:0x (0.241.54 diff, channel-post-pictures.ts:124): a channel picture's server copy (＠m · ＠x) that fails
// with anything but «not there» (MediaGone) — Storage 403, say, the day app_config/photo_sizes since turns on (12-01) —
// failed the picture outright: no original, nothing remembered. The chat path (photo-previews.ts:221-223) counts 403 as
// missing too; here a failure that is not a cancel is remembered and the original is read instead (B364 §4-5 6).
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const md5 = createHash('md5').update(png).digest('base64')
const path = 'channel_posts/ch1/post1-0.jpg', copy = 'channel_posts/ch1/post1-0@m.jpg'
const credentials = () => ({ signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 60000 }) } as unknown as ReadCredentials)

function server(copyStatus: number) {
  const original = globalThis.fetch, asked: string[] = []
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('authorizeMorseMediaRead')) {
      const resourceURL = (JSON.parse(String(init?.body ?? '{}')) as { data?: { resourceURL?: string } }).data?.resourceURL ?? ''
      asked.push(`grant ${resourceURL.split('/').pop()}`)
      return new Response(JSON.stringify({ result: { ok: true, resourceURL } }), { status: 200 })
    }
    const object = decodeURIComponent(url.split('/o/')[1]!.split('?')[0]!)
    asked.push(`${url.includes('alt=media') ? 'media' : 'meta'} ${object.split('/').pop()}`)
    if (object === copy) return new Response('denied', { status: copyStatus })
    if (!url.includes('alt=media')) return new Response(JSON.stringify({ bucket: storageBucket, name: object, size: String(png.length), generation: '1', metageneration: '1', md5Hash: md5, contentType: 'image/png', metadata: { postId: 'post1' } }), { status: 200 })
    return new Response(new Uint8Array(png), { status: 200, headers: { 'content-length': String(png.length), 'content-type': 'image/png', 'x-goog-hash': `crc32c=AAAAAA==,md5=${md5}`,
      'x-goog-generation': '1', 'x-goog-metageneration': '1', 'x-goog-meta-postId': 'post1' } })
  }) as typeof fetch
  return { asked, restore: () => { globalThis.fetch = original } }
}
const source = () => ({ path, video: false, postId: 'post1', blur: '', width: 1, height: 1, sizing: { need: 300, longEdge: 2000, createdAt: Date.now() - 3600_000 } })
async function ready(pictures: ChannelPostPictures, key: string): Promise<string | undefined> {
  for (let i = 0; i < 100; i++) { const status = pictures.snapshot(key)?.status; if (status === 'ready' || status === 'error') return status; await new Promise(resolve => setTimeout(resolve, 10)) }
  return pictures.snapshot(key)?.status
}

for (const status of [403, 500]) {
  test(`a channel picture whose server copy answers ${status} is drawn from the original`, async () => {
    const net = server(status)
    try {
      const pictures = new ChannelPostPictures(credentials(), source, () => {}, '__channel-post-picture', async () => 0)
      pictures.setWanted(['ch1/post1/0'])
      assert.equal(await ready(pictures, 'ch1/post1/0'), 'ready', `asked: ${net.asked.join(' · ')}`)
      assert.ok(net.asked.includes('media post1-0@m.jpg'), 'the copy was tried first')
      assert.ok(net.asked.includes('media post1-0.jpg'), 'then the original')
      pictures.close()
    } finally { net.restore() }
  })
}
