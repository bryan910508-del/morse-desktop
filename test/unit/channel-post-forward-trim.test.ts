import assert from 'node:assert/strict'
import { test } from 'node:test'
import { channelPostCopies, channelPostCopyable, maxChannelCopyCaption } from '../../src/main/accounts/forward-media-share'
import type { FirestoreDocument } from '../../src/main/network/firestore-values'

// Review 11-25 14:4x (server cross-check reports/server/2026-11-25-b585-app-call-conformance.md ②; contract B585 :65 덧 4):
// the 1024 is counted on the words with their outer spaces and newlines taken off, in UTF-16 units, as iOS sends a caption
// (MorseChatMediaCaption.sendable: limited, then trimmed) and Android counts. A post whose words are 1024 with blank lines
// around them still goes as copies, and its first copy carries the words without them.
const bucket = 'talky-a38c3.firebasestorage.app'
const gs = (path: string) => `gs://${bucket}/${path}`
const str = (value: string) => ({ stringValue: value }), int = (value: number) => ({ integerValue: String(value) })
const list = (values: unknown[]) => ({ arrayValue: { values } })
const photo = { name: 'p', fields: { mediaKeys: list([str(gs('channel_posts/ch1/a.jpg'))]), mediaTypes: list([str('image')]),
  mediaWidthsPx: list([int(800)]), mediaHeightsPx: list([int(800)]) } } as unknown as FirestoreDocument
const shared = { sourceURLs: [gs('channel_posts/ch1/a.jpg')], resourceURLs: [gs('chat_media/chpost_ch1/g1_a.jpg')], resourceSizes: [5] }

test('the 1024 counts the trimmed words', () => {
  assert.equal(maxChannelCopyCaption, 1024)
  const padded = `\n  ${'a'.repeat(1024)}  \n\n`
  assert.equal(channelPostCopyable(photo, 'ch1', padded), true, 'outer blanks are not counted')
  assert.equal(channelPostCopies(photo, 'ch1', shared, padded)?.[0]?.caption, 'a'.repeat(1024), 'the copy carries the trimmed words')
  const over = `  ${'a'.repeat(1025)}  `
  assert.equal(channelPostCopyable(photo, 'ch1', over), false)
  assert.equal(channelPostCopies(photo, 'ch1', shared, over), null)
  assert.equal(channelPostCopies(photo, 'ch1', shared, ' \n ')?.[0]?.caption, '', 'blank words: no caption')
  assert.equal(channelPostCopies(photo, 'ch1', shared, `  안녕 ${'😀'.repeat(2)}  `)?.[0]?.caption, `안녕 ${'😀'.repeat(2)}`)
})
