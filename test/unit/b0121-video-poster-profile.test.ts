import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { postPhotoBytes } from '../../src/shared/channel-post-photo'
import { postVideoFrame } from '../../src/renderer/src/channels/channel-post-video'

// 12-23 20:00, the first video posted for real: «게시» was refused. Every JPEG a canvas of this Electron makes carries a colour
// profile (APP2 ICC_PROFILE, 472 bytes — measured on a page and an off-screen canvas, with a video and without), and a post's
// picture may carry none (background-photo-bytes.ts). The photo makers drop it (withoutMetadata); the video's picture did not.
// The tests' own JPEGs had no profile, so none of them saw it.
const segment = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body]
const canvasJPEG = (width: number, height: number) => new Uint8Array([0xff, 0xd8, ...segment(0xe0, [...Buffer.from('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0]),
  ...segment(0xe2, [...Buffer.from('ICC_PROFILE\0'), 1, 1, ...new Array<number>(456).fill(7)]), ...segment(0xdb, new Array<number>(65).fill(1)),
  ...segment(0xc0, [8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 0, 3, 0x11, 0]), ...segment(0xda, [3, 1, 0, 2, 0, 3, 0, 0, 63, 0]), 1, 2, 3, 0xff, 0xd9])

test('the canvas\'s own JPEG is refused as a post\'s picture', () => { assert.throws(() => postPhotoBytes(canvasJPEG(576, 1024))) })

test('a video\'s picture is one a post may carry', async () => {
  const world = globalThis as unknown as Record<string, unknown>, before = { document: world.document, FileReader: world.FileReader }
  class Video extends EventTarget { videoWidth = 1080; videoHeight = 1920; duration = 11.3; preload = ''; playsInline = false; muted = false; #time = 0
    set src(_: string) { setImmediate(() => this.dispatchEvent(new Event('loadedmetadata'))) }
    get currentTime() { return this.#time } set currentTime(at: number) { this.#time = at; setImmediate(() => this.dispatchEvent(new Event('seeked'))) }
    pause() {} load() {} removeAttribute() {} }
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage() {} }), toBlob(done: (blob: Blob) => void) { done(new Blob([canvasJPEG(this.width, this.height)], { type: 'image/jpeg' })) } }
  world.document = { createElement: (tag: string) => tag === 'video' ? new Video() : canvas }
  world.FileReader = class { result = ''; onload: (() => void) | null = null; readAsDataURL(blob: Blob) { void blob.arrayBuffer().then(bytes => { this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString('base64')}`; this.onload?.() }) } }
  try {
    const url = await postVideoFrame('morse://app/video', 0, new AbortController().signal)
    assert.ok(url.startsWith('data:image/jpeg;base64,'))
    const bytes = new Uint8Array(Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'))
    assert.equal(postPhotoBytes(bytes), bytes)
  } finally { Object.assign(world, before) }
})

test('every picture made on a canvas for a post or a story drops the profile', () => {
  for (const file of ['channels/channel-post-video.ts', 'photos/channel-post-photo-worker.ts', 'photos/story-composer-photo-worker.ts', 'photos/chat-photo-worker.ts', 'stories/story-composer.tsx', 'channels/channel-stories.tsx'])
    assert.match(readFileSync(`src/renderer/src/${file}`, 'utf8'), /withoutMetadata\(|postJPEG\(/, file)
})
