import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { decodeChannelPost } from '../../src/main/accounts/channel-posts'

// Review 11-30 18:0x ③ (2-04 release review main F5, 2-18): a subscribers-only post goes into chats only as copies — its
// media shared, or its words alone (#37 ①-가 · ③) — never as the card. One that can be neither (a caption past 1024 with
// its media, more than 20 items, or words no chat message can be as they stand) still showed «전달», then ended with
// «지금 전달할 수 없어요» after the box. tdesktop leaves «Forward» out of a message's menu when it cannot go
// (history_view_context_menu.cpp:598 `!item->allowsForward()`, the action :612). The post now says whether it goes as a
// copy (channelPostCopyable or channelPostWords, the same rules the forward uses), and the menu offers «전달» by it.

const channelId = 'ch-1'
const post = (fields: Record<string, unknown>): FirestoreDocument => ({ name: `${documents}/channels/${channelId}/posts/p-1`, updateTime: '2026-11-27T10:00:00Z',
  fields: { channelId: { stringValue: channelId }, authorId: { stringValue: 'u-1' }, visibility: { stringValue: 'subscribers' },
    createdAt: { timestampValue: { seconds: '1795770000', nanos: 0 } }, ...fields } } as unknown as FirestoreDocument)
const photo = { mediaKeys: { arrayValue: { values: [{ stringValue: `gs://x/channel_posts/${channelId}/a.jpg` }] } }, mediaTypes: { arrayValue: { values: [{ stringValue: 'image' }] } },
  mediaWidthsPx: { arrayValue: { values: [{ integerValue: '100' }] } }, mediaHeightsPx: { arrayValue: { values: [{ integerValue: '100' }] } } }
const copyable = (fields: Record<string, unknown>): unknown => (decodeChannelPost(post(fields), channelId, 'member', 'u-2') as unknown as { forwardsAsCopy?: boolean }).forwardsAsCopy

test('③-a the post says whether it goes as a copy: words alone yes; with media past 1024 no', () => {
  assert.equal(copyable({ text: { stringValue: '안녕하세요' } }), true)
  assert.equal(copyable({ text: { stringValue: '' } }), false)
  assert.equal(copyable({ text: { stringValue: '가'.repeat(5000) } }), true, 'words alone go whatever their length')
  assert.equal(copyable({ text: { stringValue: '가'.repeat(5000) }, ...photo }), false)
})

test('③-b the menu offers «전달» for a subscribers-only post only when it goes as a copy', () => {
  const section = readFileSync('src/renderer/src/channels/channel-section.tsx', 'utf8')
  assert.match(section, /post\.visibility === 'subscribers' && forwardMedia && post\.forwardsAsCopy === true/)
})
