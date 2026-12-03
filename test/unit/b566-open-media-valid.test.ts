import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { channelPostMediaPath, channelPostRevision } from '../../src/main/media/channel-post-media-document'
import { storageBucket } from '../../src/main/media/media-document'
import type { FirestoreDocument } from '../../src/main/network/firestore-values'

// B566 (B371 v2 joint 11-09, C1 7571): a channel video that was playing went back to «불러오는 중» when the post changed.
// The open selection asked the post's revision — the whole document's hash — so a like or a comment count closed it.
const gs = (path: string) => ({ stringValue: `gs://${storageBucket}/${path}` })
const strings = (...values: object[]) => ({ arrayValue: { values } })
function post(change: { likes?: number; video?: string; updated?: string } = {}): FirestoreDocument {
  return { name: 'projects/p/databases/(default)/documents/channels/ch1/posts/p1', updateTime: { seconds: change.updated ?? '100', nanos: 0 } as never,
    fields: { mediaKeys: strings(gs(`channel_videos/ch1/${change.video ?? 'v1.mp4'}`), gs('channel_posts/ch1/a.jpg')),
      mediaTypes: strings({ stringValue: 'video' }, { stringValue: 'image' }), thumbnailKeys: strings(gs('channel_video_thumbs/ch1/v1.jpg'), { stringValue: '' }),
      likeCount: { integerValue: String(change.likes ?? 0) }, likedBy: strings(...Array.from({ length: change.likes ?? 0 }, (_, i) => ({ stringValue: `u${i}` }))) } as never }
}

test('a like or a comment count changes the revision but not the file an opened item reads', () => {
  const before = post(), liked = post({ likes: 1, updated: '200' })
  assert.notEqual(channelPostRevision(liked), channelPostRevision(before), 'the revision is the whole document — any write moves it')
  assert.equal(channelPostMediaPath(liked, 'ch1', 0, 'video'), channelPostMediaPath(before, 'ch1', 0, 'video'))
  assert.equal(channelPostMediaPath(liked, 'ch1', 0, 'video'), 'channel_videos/ch1/v1.mp4')
  assert.equal(channelPostMediaPath(liked, 'ch1', 1, 'image'), 'channel_posts/ch1/a.jpg')
  // The same document delivered again reads the same revision (no reordering on the way: firestore-values.ts document()).
  assert.equal(channelPostRevision(JSON.parse(JSON.stringify(before))), channelPostRevision(before))
})

test('an item whose file was replaced reads another path, and a missing item none', () => {
  assert.equal(channelPostMediaPath(post({ video: 'v2.mp4' }), 'ch1', 0, 'video'), 'channel_videos/ch1/v2.mp4')
  assert.equal(channelPostMediaPath(post(), 'ch1', 5, 'video'), null)
  assert.equal(channelPostMediaPath(post(), 'ch1', 1, 'video'), null, 'a picture has no video file')
})

test('both media sources open and keep media by the post and its item path, not by the revision', () => {
  for (const file of ['src/main/accounts/channel-posts.ts', 'src/main/accounts/channel-public-preview.ts']) {
    const source = readFileSync(file, 'utf8'), body = source.slice(source.indexOf('private mediaSource('), source.indexOf('private mediaSource(') + 1200)
    assert.doesNotMatch(body.slice(0, body.indexOf('return path')), /channelPostRevision/, file)
    assert.match(body, /channelPostMediaPath\(doc, request\.channelId, request\.index, request\.presentation\)/, file)
  }
  // The open selection is dropped when the path it reads differs (another file) or the post is gone (the source throws).
  assert.match(readFileSync('src/main/accounts/channel-post-media.ts', 'utf8'), /this\.source\(media\.request\) !== media\.path/)
})
