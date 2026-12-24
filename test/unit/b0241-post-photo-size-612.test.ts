import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { postJPEG } from '../../src/renderer/src/photos/jpeg-metadata'
import { maxPostPhotoBytes, maxPostPhotoEdge } from '../../src/shared/channel-post-photo'

// #612 (the user 12-23 20:16: «데스크탑에서는 영상이나 사진이 뿌옇게 보인다»): a channel post's photo went up at 1024 px as JPEG 0.7. The photo part
// of the 1-21 change (f1cf048f); a video cannot be posted from this version.
test('#612 a post photo is 1920 px, written at 0.85 and lower only when that is over the limit', async () => {
  assert.equal(maxPostPhotoEdge, 1920)
  const asked: number[] = [], jpeg = (length: number) => new Blob([Uint8Array.from([0xff, 0xd8, 0xff, 0xe2, 0, 4, 1, 2, 0xff, 0xda]), new Uint8Array(length)])
  const small = await postJPEG(async quality => { asked.push(quality); return jpeg(1000) })
  assert.deepEqual(asked, [.85]); assert.equal(small.size, 1004, 'the colour profile (6 bytes here) is dropped')
  asked.length = 0
  const fitted = await postJPEG(async quality => { asked.push(quality); return jpeg(quality > .8 ? maxPostPhotoBytes : 1000) })
  assert.deepEqual(asked, [.85, .7]); assert.ok(fitted.size <= maxPostPhotoBytes)
  assert.match(readFileSync('src/renderer/src/photos/channel-post-photo-worker.ts', 'utf8'), /postJPEG\(quality => drawn\.convertToBlob\(\{ type: 'image\/jpeg', quality \}\)\)/)
})
