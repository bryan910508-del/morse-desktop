import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { gridVideoStop } from '../../src/renderer/src/channels/channel-video-steps'
import type { ChannelPostMediaItem } from '../../src/shared/channel-post-media'

// #140 Desktop (review 12-03 15:1x ①; contracts/channel-video-feed.md §3-2; plan reports/desktop/2026-12-03-plan-140-desktop.md):
// the media grid's tile whose shown item is a video that plays opens that video in the channel media viewer — ↑/↓ then
// move through the channel's videos — instead of the post card first. A picture, a locked or unreadable item keeps the
// post card, as now.
const item = (index: number, kind: ChannelPostMediaItem['kind'], picture: boolean, available = true, videoAvailable = kind === 'video'): ChannelPostMediaItem =>
  ({ index, kind, available, videoAvailable, blur: '', picture: picture ? { status: 'ready', url: 'blob:x', video: kind === 'video' } : null } as unknown as ChannelPostMediaItem)

test('V-1 a video tile opens its video; a picture tile does not', () => {
  assert.deepEqual(gridVideoStop({ id: 'p1', media: [item(0, 'video', true)] }), { postId: 'p1', index: 0 })
  assert.equal(gridVideoStop({ id: 'p2', media: [item(0, 'image', true)] }), null)
  assert.equal(gridVideoStop({ id: 'p3', media: [] }), null)
})

test('V-2 a locked or unplayable video keeps the post card', () => {
  assert.equal(gridVideoStop({ id: 'p1', media: [item(0, 'video', true, false)] }), null, 'subscribers-only')
  assert.equal(gridVideoStop({ id: 'p1', media: [item(0, 'video', true, true, false)] }), null, 'no playable video')
  assert.equal(gridVideoStop({ id: 'p1', media: [item(0, 'unsupported', false)] }), null)
})

test('V-3 the tile follows the item it shows: the first with a picture, else the first', () => {
  assert.equal(gridVideoStop({ id: 'a', media: [item(0, 'image', true), item(1, 'video', true)] }), null, 'shows the picture')
  assert.deepEqual(gridVideoStop({ id: 'b', media: [item(0, 'video', false), item(1, 'video', true)] }), { postId: 'b', index: 1 }, 'shows the second')
  assert.deepEqual(gridVideoStop({ id: 'c', media: [item(0, 'video', false)] }), { postId: 'c', index: 0 }, 'no picture yet: the first')
})

test('V-4 wired: the grid opens the viewer on that video, else the post card', () => {
  const section = readFileSync('src/renderer/src/channels/channel-section.tsx', 'utf8')
  assert.match(section, /onOpen=\{\(\) => \{ const stop = gridVideoStop\(post\); if \(stop\) showChannelMedia\(accountUid, channelId, requestId, post, stop\.index, name\); else setViewing\(post\.id\) \}\}/)
  assert.match(readFileSync('src/renderer/src/channels/channel-section.tsx', 'utf8'), /const item = post\.media\.find\(entry => entry\.picture\) \?\? post\.media\[0\]/, 'the tile still shows the same item')
})
