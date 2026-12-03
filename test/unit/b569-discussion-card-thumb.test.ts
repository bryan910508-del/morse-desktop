import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import { decodeMessage, documents, type FirestoreDocument, type ReadDialog, type WireObject } from '../../src/main/network/firestore-values'
import { channelPostCardMetadata } from '../../src/main/media/message-media-metadata'
import { storageBucket } from '../../src/main/media/media-document'
import { channelPostCardRatio } from '../../src/renderer/src/history/message'
import type { ChatMessage } from '../../src/shared/model'

// B569 (contracts/B569-discussion-mirror-thumb.md §3): the server's copy of a channel post in its discussion room
// (chpost_{postId}) carries the post's blur and size under a chat message's names; the card keeps the first item's,
// so it draws blurred first at its picture's own shape. Shapes below are the copy as functions/morse-channel-mirror-
// media.js writes it (server 17fcc3eb, not yet deployed): one photo · one video · several.
const channelId = 'ch1', me = 'me', author = 'owner'
const picture = `https://firebasestorage.googleapis.com/v0/b/${storageBucket}/o/${encodeURIComponent(`channel_posts/${channelId}/p1.jpg`)}?alt=media`
const blur = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAg=', second = '/9j/4AAQSkZJRgABAgAAAQABAAD/2wBDAAg='
const room = { summary: { id: `channel_discuss_${channelId}`, version: '1:0', kind: 'group', title: '토론방', participantUids: [me, author], preview: '', unreadCount: 0,
  markedUnread: false, readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null, discussion: true, channelId },
cutoff: null, participantNames: { [me]: '나', [author]: '채널' }, accountUid: me } as unknown as ReadDialog
const int = (value: number): WireObject => ({ integerValue: String(value) }) as WireObject
const ints = (values: number[]): WireObject => ({ arrayValue: { values: values.map(int) } }) as WireObject
const strings = (values: string[]): WireObject => ({ arrayValue: { values: values.map(stringValue => ({ stringValue })) } }) as WireObject
function copy(extra: Record<string, WireObject>, keys = 1): FirestoreDocument {
  return { name: `${documents}/chats/${room.summary.id}/messages/chpost_p1`, updateTime: { seconds: '1', nanos: 0 },
    fields: { createdAt: { timestampValue: { seconds: '1750000000', nanos: 0 } }, senderId: { stringValue: author }, type: { stringValue: 'channelPost' },
      isSystem: { booleanValue: true }, channelId: { stringValue: channelId }, channelPostId: { stringValue: 'p1' }, channelName: { stringValue: '채널' },
      thumbnailUrl: { stringValue: picture }, text: { stringValue: '새 게시물' }, aspectRatio: { stringValue: '4:5' },
      mediaKeys: strings(Array.from({ length: keys }, (_, index) => `channel_posts/${channelId}/p1_${index}.jpg`)), ...extra } } as unknown as FirestoreDocument
}

test('one photo: the card carries its blur and size, and takes its shape from them', () => {
  const message = decodeMessage(copy({ thumbData: { stringValue: blur } as WireObject, mediaWidthPx: int(819), mediaHeightPx: int(1024) }), room)!
  assert.equal(message.system, true)
  assert.deepEqual(message.mediaMetadata, { thumbData: blur, mediaWidthPx: 819, mediaHeightPx: 1024 })
  assert.equal(channelPostCardRatio(message), 819 / 1024)
})

test('one video: its blur and its videoWidthPx · videoHeightPx are the card picture\'s', () => {
  assert.deepEqual(channelPostCardMetadata(copy({ thumbData: { stringValue: blur } as WireObject, videoWidthPx: int(1080), videoHeightPx: int(1920) })),
    { thumbData: blur, mediaWidthPx: 1080, mediaHeightPx: 1920 })
})

test('several: the first item\'s own blur and size (thumbDatas[0], imageWidthsPx[0]); an empty first blur falls back to thumbData', () => {
  assert.deepEqual(channelPostCardMetadata(copy({ thumbData: { stringValue: blur } as WireObject, thumbDatas: strings([second, blur, '']),
    imageWidthsPx: ints([1024, 800, 600]), imageHeightsPx: ints([1024, 1000, 750]) }, 3)), { thumbData: second, mediaWidthPx: 1024, mediaHeightPx: 1024 })
  assert.deepEqual(channelPostCardMetadata(copy({ thumbData: { stringValue: blur } as WireObject, thumbDatas: strings(['', second, '']) }, 3)), { thumbData: blur })
})

test('a copy without them (an old copy, the server before 17fcc3eb) reads as before: no metadata, the post\'s aspectRatio, else 4:5', () => {
  const message = decodeMessage(copy({}), room)!
  assert.equal(message.mediaMetadata, null)
  assert.equal(channelPostCardRatio(message), 4 / 5)
  assert.equal(channelPostCardRatio({ ...message, channelPost: { ...message.channelPost!, ratio: 1 } } as ChatMessage), 1)
})

test('each part is read on its own: a malformed one is left out and the rest kept', () => {
  // A size out of the read bounds, a zero, an array not as long as the items, or one side missing: no size, blur kept.
  for (const size of [{ mediaWidthPx: int(0), mediaHeightPx: int(10) }, { mediaWidthPx: int(1_000_001), mediaHeightPx: int(10) }, { mediaWidthPx: int(10) },
    { mediaWidthPx: { stringValue: '10' } as WireObject, mediaHeightPx: int(10) }])
    assert.deepEqual(channelPostCardMetadata(copy({ thumbData: { stringValue: blur } as WireObject, ...size })), { thumbData: blur }, JSON.stringify(size))
  assert.deepEqual(channelPostCardMetadata(copy({ imageWidthsPx: ints([10, 10]), imageHeightsPx: ints([10, 10]), thumbData: { stringValue: blur } as WireObject }, 3)), { thumbData: blur })
  // A blur that is not base64, or over the bound: no blur, size kept.
  for (const thumb of ['not base64!', 'A'.repeat(100_001)])
    assert.deepEqual(channelPostCardMetadata(copy({ thumbData: { stringValue: thumb } as WireObject, mediaWidthPx: int(10), mediaHeightPx: int(20) })), { mediaWidthPx: 10, mediaHeightPx: 20 })
  // A thumbDatas the server would not keep (more entries than items) is left out; thumbData still answers.
  assert.deepEqual(channelPostCardMetadata(copy({ thumbData: { stringValue: blur } as WireObject, thumbDatas: strings([second, second, second]) }, 2)), { thumbData: blur })
})

test('other system lines and a secret room still carry no metadata; ordinary photo messages read as before', () => {
  const notice = decodeMessage({ ...copy({ thumbData: { stringValue: blur } as WireObject }), fields: { ...copy({}).fields, type: { stringValue: 'text' }, thumbData: { stringValue: blur } } } as unknown as FirestoreDocument, room)
  assert.equal(notice?.mediaMetadata, null)
  const source = readFileSync('src/main/network/firestore-values.ts', 'utf8')
  assert.match(source, /mediaMetadata: encrypted \? null : card \? \(attachments\.length \? channelPostCardMetadata\(doc\) : null\) : system \? null : messageMediaMetadata\(doc, kind, attachments\.length, circular\)/)
  // The card's tile draws what a photo bubble draws: its blur first (albumPlaceholder → thumbData), at the card's ratio.
  assert.match(readFileSync('src/renderer/src/history/message.tsx', 'utf8'), /label=\{tr\('채널 게시물'\)\} single ratio=\{channelPostCardRatio\(message\)\} shape="fixed"/)
})
