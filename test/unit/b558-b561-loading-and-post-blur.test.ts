import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { postPhotoList } from '../../src/shared/channel-post-photo'
import { postCreationContext, writeChannelPostCreation } from '../../src/main/network/channel-post-creation-write'
import { documents, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'
import { postCreationRequest } from '../../src/shared/channel-post-creation'
import { PhotoPreviews } from '../../src/main/media/photo-previews'
import type { MediaResource } from '../../src/main/media/media-document'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'

// B561: a channel post's pictures carry their size and a 24px blurred JPEG, as iOS writes them
// (MorseChannelOutbox.swift:88-128 · ChannelMediaPreview.swift:131-156).
const photo = (over: Record<string, unknown> = {}) => ({ id: randomUUID(), sha256: 'a'.repeat(64), md5: 'A'.repeat(22) + '==', size: 2048, ...over })

test('a post photo may carry its size and blur; a record from before carries neither', () => {
  assert.deepEqual(postPhotoList([photo({ width: 1024, height: 768, blur: 'AAAA/+8=' })]).map(item => [item.width, item.height, item.blur]), [[1024, 768, 'AAAA/+8=']])
  assert.equal(postPhotoList([photo()])[0]!.width, undefined)
  for (const bad of [{ width: 100 }, { width: 1921, height: 10 }, { width: 0, height: 10 }, { width: 10.5, height: 10 }, { blur: '' }, { blur: 'not base64!' }, { blur: 'A'.repeat(4097) }, { other: 1 }])
    assert.throws(() => postPhotoList([photo(bad)]), JSON.stringify(bad))
})

const uid = 'owner1', channelId = 'ch1', stamp = { seconds: '1790121600', nanos: 0 }
const channel = { name: `${documents}/channels/${channelId}`, updateTime: stamp, createTime: stamp,
  fields: { name: { stringValue: '채널' }, ownerId: { stringValue: uid }, isPublic: { booleanValue: true } } } as unknown as FirestoreDocument
async function written(photos: ReturnType<typeof photo>[]): Promise<Record<string, WireObject>> {
  const source = { channel, admin: undefined }
  const request = postCreationRequest({ channelId, text: '글', visibility: 'public', id: randomUUID(), draftRevision: randomUUID(), photos, ...postCreationContext(uid, channelId, source) })
  let fields: Record<string, WireObject> = {}
  const client = { commit: (body: WireObject, _metadata: unknown, _options: unknown, callback: (error: null, response: WireObject) => void) => {
    fields = ((body.writes as WireObject[])[0]!.update as WireObject).fields as Record<string, WireObject>
    callback(null, { commitTime: stamp, writeResults: [{ updateTime: stamp, transformResults: [{ timestampValue: stamp }] }] })
    return { cancel: () => {} }
  } }
  await writeChannelPostCreation(client as never, {} as never, uid, request, source, new AbortController().signal)
  return fields
}
const strings = (field: WireObject | undefined) => ((field?.arrayValue as { values?: { stringValue?: string }[] } | undefined)?.values ?? []).map(value => value.stringValue)
const numbers = (field: WireObject | undefined) => ((field?.arrayValue as { values?: { integerValue?: string }[] } | undefined)?.values ?? []).map(value => Number(value.integerValue))

test('the post writes one blur and one size for every picture in its order, as iOS does', async () => {
  const fields = await written([photo({ width: 1024, height: 768, blur: 'QUJD' }), photo({ width: 600, height: 800 })])
  assert.deepEqual(strings(fields.thumbDataBase64), ['QUJD', ''])
  assert.deepEqual(numbers(fields.mediaWidthsPx), [1024, 600])
  assert.deepEqual(numbers(fields.mediaHeightsPx), [768, 800])
  assert.equal(strings(fields.mediaKeys).length, 2)
})

test('a post with nothing to say about its pictures writes no empty arrays', async () => {
  const fields = await written([photo()])
  assert.equal(fields.thumbDataBase64, undefined)
  assert.equal(fields.mediaWidthsPx, undefined)
  assert.equal(fields.mediaHeightsPx, undefined)
  const text = await written([])
  assert.equal(text.mediaKeys, undefined)
})

// B558: the bubble's cancel stops its picture loading (tdesktop _cancell while loading, history_view_photo.cpp:766-777).
test('cancelling a photo loading in its bubble stops its request and answers nothing', async () => {
  const credentials = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'token', appCheckToken: 'check' }) } as unknown as ReadCredentials
  const resource: MediaResource = { path: 'chat_media/c1/m1.jpg', summary: { index: 0, kind: 'image', name: '사진', available: true, blind: false } }
  const original = globalThis.fetch
  let aborted = false
  globalThis.fetch = ((_input: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => { aborted = true; reject(init.signal!.reason) })
  })) as typeof fetch
  try {
    const previews = new PhotoPreviews(credentials, () => resource)
    const request = { requestId: 'r1', messageId: 'm1', version: '1:0', index: 0 }
    const loading = previews.load('c1', request)
    await new Promise(resolve => setTimeout(resolve, 10))
    previews.cancel('c1', { ...request, requestId: 'r2' })
    assert.equal(await loading, null)
    assert.equal(aborted, true, 'the request itself stopped')
    previews.close()
  } finally { globalThis.fetch = original }
})

test('the bubble draws the cancel ring while loading and the grid draws nothing over its picture', () => {
  const source = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  // B573: the states live in photo-load.ts (b573-refused-ring.test.ts); the bubble draws from its view.
  assert.match(source, /const view = photoLoadView\(load, showable, Boolean\(preview\), grid\)/)
  assert.match(source, /const \{ loading, cancels \} = view/)
  assert.match(source, /cancels \? <span className="media-download media-loading" aria-hidden="true"><Spinner size=\{40\} \/><X size=\{20\} \/><\/span>\s*: loading \|\| \(grid && placeholder\) \? null/)
  assert.match(source, /else if \(cancels\) cancel\(\)/)
})
