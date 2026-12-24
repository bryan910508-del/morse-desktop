import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelPostMediaSession } from '../../src/main/accounts/channel-post-media'

// Review 11-30 21:0x F2 (#140, contracts/channel-video-feed.md §3-5 · §3-9): while a channel video plays in the viewer,
// the next video's first part (≈1 MiB) is kept ahead in this account's cache — only the next, not the one before, none
// while power saving is on, one at a time, stopped when the viewer moves on, closes or leaves the window. tdesktop reads
// ahead the media after the one shown (media_view_overlay_widget.cpp:203).
type Session = { prefetch?(request: unknown): void; clear(): void; leaveWindow(): void }
const proto = ChannelPostMediaSession.prototype as unknown as Session
const request = (presentation: 'image' | 'video') => ({ requestId: 'r', channelId: 'c', postId: 'p', revision: 'a'.repeat(64), index: 0, selectionId: 's', presentation })

test('F2-1 a picture, or media outside channel_videos, is not read ahead', () => {
  assert.equal(typeof proto.prefetch, 'function', 'prefetch')
  const sources: string[] = []
  const owner = Object.assign(Object.create(ChannelPostMediaSession.prototype), { auth: { signal: new AbortController().signal }, prefetching: null, selected: null,
    source: () => { sources.push('read'); return 'channel_media/c/p/0.jpg' } }) as Session & { prefetching: unknown }
  owner.prefetch!(request('image'))
  assert.deepEqual(sources, [], 'a picture asks nothing')
  owner.prefetch!(request('video'))
  assert.equal(owner.prefetching, null)
})

test('F2-2 a new selection, closing or leaving the window stops what is read ahead', () => {
  for (const leave of ['clear', 'leaveWindow'] as const) {
    let closed = 0
    const owner = Object.assign(Object.create(ChannelPostMediaSession.prototype), { auth: { signal: new AbortController().signal }, selected: null, value: null, timer: null,
      prefetching: { path: 'channel_videos/c/p/0.mp4', ranged: { close: () => { closed++ } } }, changed: () => {} }) as Session & { prefetching: unknown }
    owner[leave]()
    assert.equal(closed, 1, leave)
    assert.equal(owner.prefetching, null, leave)
  }
})

test('F2-3 the viewer asks for the next video only, never while power saving; main and the bridge carry it', () => {
  const viewer = readFileSync('src/renderer/src/channels/channel-media-viewer.tsx', 'utf8')
  assert.match(viewer, /if \(media\?\.status !== 'ready' \|\| media\.presentation !== 'video' \|\| saving \|\| !listed\) return/)
  assert.match(viewer, /const to = videoStep\(listed, \{ postId: post\.id, index \}, 1\)/)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /handle\('prefetch-channel-post-media', \(uid, raw\) => \{\n\s*if \(screenLocked\) return\n\s*accounts\.requireActive\(identifier\(uid\)\)\.channels\.posts\.media\.prefetch\(channelPostMediaRequest\(raw\)\)/)
  assert.match(main, /handle\('prefetch-public-preview-media', \(uid, raw\) => \{\n\s*if \(screenLocked\) return\n\s*accounts\.requireActive\(identifier\(uid\)\)\.channelPublicPreview\.media\.prefetch\(channelPostMediaRequest\(raw\)\)/)
  const bridge = readFileSync('src/preload/index.ts', 'utf8')
  assert.match(bridge, /prefetchChannelPostMedia: \(uid, request\) => ipcRenderer\.invoke\('morse:prefetch-channel-post-media', uid, request\)/)
  assert.match(bridge, /prefetchPublicPreviewMedia: \(uid, request\) => ipcRenderer\.invoke\('morse:prefetch-public-preview-media', uid, request\)/)
})
