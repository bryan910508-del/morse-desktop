import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { messageMediaMetadata } from '../../src/main/media/message-media-metadata'
import { blurThumb } from '../../src/main/media/channel-post-media-document'
import { inlineJpegFits, inlineJpegSrc } from '../../src/shared/media-metadata'
import type { FirestoreDocument } from '../../src/main/network/firestore-values'

// Review 12-22 23:5x (Android's review found it: a received thumbData is decoded with no look at its size — a 75 KB
// progressive JPEG of 5,200 × 5,200 brought the app down each time the room opened). A placeholder is a few dozen pixels;
// its JPEG says its size in its frame header (SOF), and the decoder makes a bitmap of that size whatever the bytes are.
// Desktop read such a placeholder on every path (a chat's thumbData, an album's thumbDatas, a file's picture, a channel
// post's blur) and drew it as it came. Now every draw goes through inlineJpegSrc: drawn only when the frame is at most
// 4096 on a side and 4 MP — the decode is where the size costs, whichever way the bytes came (a forward's copy too).
const jpeg = (width: number, height: number, sof = 0xc2, garbage = false): string => {
  const bytes = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0,
    ...(garbage ? [0x00, 0x12, 0x34] : []), // bytes between segments, which libjpeg skips to the next marker
    0xff, 0xdb, 0, 4, 0, 0,
    0xff, sof, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0,
    0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 0, 0, 0, 0xff, 0xd9]
  return Buffer.from(bytes).toString('base64')
}
const doc = (fields: Record<string, unknown>): FirestoreDocument => ({ name: 'x', fields } as unknown as FirestoreDocument)

test('the frame header is read: 4096 on a side and 4 MP at most, a JPEG only', () => {
  assert.equal(inlineJpegFits(jpeg(40, 30)), true)
  assert.equal(inlineJpegFits(jpeg(40, 30, 0xc0)), true, 'baseline too')
  assert.equal(inlineJpegFits(jpeg(5200, 5200)), false)
  assert.equal(inlineJpegFits(jpeg(5200, 5200, 0xc2, true)), false, 'past bytes libjpeg skips')
  assert.equal(inlineJpegFits(jpeg(40, 30, 0xc2, true)), true)
  assert.equal(inlineJpegFits(jpeg(4097, 10)), false); assert.equal(inlineJpegFits(jpeg(2100, 2000)), false, 'over 4 MP')
  assert.equal(inlineJpegFits(jpeg(2000, 2000)), true)
  assert.equal(inlineJpegFits(jpeg(0, 30)), false); assert.equal(inlineJpegFits(Buffer.from('not a jpeg at all').toString('base64')), false)
})

test('what reaches a bubble or a post can be that large; what is drawn cannot', () => {
  // The read paths carry it (they keep a placeholder as another app wrote it, for a forward to copy).
  const big = jpeg(5200, 5200)
  assert.equal(messageMediaMetadata(doc({ thumbData: { stringValue: big } }), 'image', 1, false)?.thumbData, big)
  assert.equal(blurThumb({ stringValue: big }), `data:image/jpeg;base64,${big}`)
  // The draw does not.
  assert.equal(inlineJpegSrc(big), ''); assert.equal(inlineJpegSrc(blurThumb({ stringValue: big })), '')
  assert.equal(inlineJpegSrc(jpeg(40, 30)), `data:image/jpeg;base64,${jpeg(40, 30)}`)
  assert.equal(inlineJpegSrc(`data:image/jpeg;base64,${jpeg(24, 18)}`), `data:image/jpeg;base64,${jpeg(24, 18)}`)
  assert.equal(inlineJpegSrc(''), ''); assert.equal(inlineJpegSrc(undefined), ''); assert.equal(inlineJpegSrc('QUJD'), '')
})

test('every draw of a placeholder goes through it: round video, photo, file, a channel post\'s blur', () => {
  const message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(readFileSync('src/renderer/src/history/round-video.tsx', 'utf8'), /\{\(frame \|\| inlineJpegSrc\(thumb\)\) && <img className=\{`round-video-thumb/, 'or the frame this app drew itself (#613)')
  assert.match(message, /\{\(frame \|\| inlineJpegSrc\(placeholder\)\) && <img className=\{`media-thumb/)
  assert.match(message, /const src = inlineJpegSrc\(thumb\)\n\s+if \(!src\) return <span className="file-message-icon">/)
  assert.doesNotMatch(message, /data:image\/jpeg;base64,\$\{/)
  for (const file of ['src/renderer/src/channels/channel-section.tsx', 'src/renderer/src/channels/channel-home.tsx']) {
    const source = readFileSync(file, 'utf8')
    assert.doesNotMatch(source, /src=\{[a-zA-Z.?]*\.blur\}/, file)
    assert.match(source, /src=\{inlineJpegSrc\([a-zA-Z.?]*\.blur\)\}/, file)
  }
})
