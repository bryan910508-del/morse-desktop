import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import React, { type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { showChannelMedia, type MediaPost } from '../../src/renderer/src/channels/channel-media-viewer'
import { showMediaViewer } from '../../src/renderer/src/media/media-viewer'
import { desktop } from '../../src/renderer/src/app/store'
import { ui } from '../../src/renderer/src/app/ui'
import type { ChatMessage, DesktopSnapshot } from '../../src/shared/model'

// #636 (the user, 12-24 «영상 켜질 때 작은 영상 플레이어 나오고 로딩 끝나면 원래 사이즈»): a <video> without a size is Chromium's 300×150, and it was drawn, with its
// bar, before the size came. Its box is the last one from the first moment, by a poster of the film's own size (viewer-video.tsx). What the box
// measures before and after was measured in Electron (reports/desktop/2026-12-24-636-video-place.md); here, what the viewers draw.
const external = React.useSyncExternalStore; Object.assign(React, { useSyncExternalStore: (subscribe: never, get: never) => external(subscribe, get, get) })
const none = (): void => {}
let revision = 0
const store = (extra: Record<string, unknown>): void => desktop.replace({ revision: ++revision, activeAccountUid: 'me', dialogs: [], openDialogs: [], channelOperations: [], preferences: { autoDownloadPhotos: { user: 0, group: 0 }, autoDownloadVideos: { user: 0, group: 0 } }, ...extra } as unknown as DesktopSnapshot)
// The viewer itself: what it is drawn in is a window of its own (viewer-surface.tsx), opened by an effect.
const drawn = (): string => renderToStaticMarkup((ui().layers.at(-1)!.render(none) as ReactElement<{ children: ReactElement }>).props.children)
const film = (html: string): string => /<video[^>]*>/.exec(html)?.[0] ?? ''
const poster = (tag: string): string => decodeURIComponent(/poster="data:image\/svg\+xml,([^"]*)"/.exec(tag)?.[1] ?? '').replaceAll('&#x27;', "'")
// 22×40, all there is of a small JPEG that says its size (media-metadata.ts inlineJpegFits).
const thumb = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 40, 0, 22, 1, 1, 0x11, 0, 0xff, 0xd9]).toString('base64')

function chat(metadata: Record<string, unknown>, kind = 'video'): string {
  store({})
  showMediaViewer('me', 'room', { id: 'm', version: 'v', kind, position: { seconds: 1, nanoseconds: 0 }, serverConfirmed: true, mediaMetadata: metadata,
    attachments: [{ index: 0, kind, available: true, name: 'a' }] } as unknown as ChatMessage, 0, '상대')
  return drawn()
}
const post = (extra: Record<string, unknown>): MediaPost => ({ id: 'p', revision: 'r', text: '', position: { seconds: 1, nanoseconds: 0 }, media: [{ index: 0, kind: 'video', available: true, videoAvailable: true, blur: '', ...extra }] }) as unknown as MediaPost
function channel(extra: Record<string, unknown>, media: Record<string, unknown> | null): string {
  const real = crypto.randomUUID; Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => 'chosen' })
  try {
    store({ channels: { items: [], posts: { status: 'ready', media: media && { selectionId: 'chosen', presentation: 'video', status: 'loading', url: null, message: '', loaded: 0, total: null, ...media } } } })
    showChannelMedia('me', 'ch', 'q', post(extra), 0, '채널')
    return drawn()
  } finally { Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: real }) }
}

test('a chat\'s video stands at the size it was sent with before anything of it is here, its picture in it and the ring over it', () => {
  const html = chat({ videoWidthPx: 1080, videoHeightPx: 1920, mediaWidthPx: 90, mediaHeightPx: 160, thumbData: thumb }), tag = film(html)
  assert.match(poster(tag), /width="1080" height="1920"/)
  assert.ok(tag.includes(`base64,${thumb}`)); assert.match(tag, /class="waiting blurred"/)
  assert.doesNotMatch(tag, / controls=/, 'no bar yet'); assert.doesNotMatch(tag, / src=/)
  assert.equal(html.match(/role="status"/g)?.length, 1, 'one ring')
  assert.ok(html.indexOf('role="status"') > html.indexOf('<video'), 'the ring is over the film')
})

test('a video whose size nobody knows is not drawn until its first frame; only the ring is', () => {
  const tag = film(chat({}))
  assert.match(tag, /class="waiting unsized"/); assert.doesNotMatch(tag, /poster=/)
  assert.match(readFileSync('src/renderer/src/styles/info.css', 'utf8'), /\.media-viewer-stage video\.waiting\.unsized \{ visibility: hidden \}/)
  assert.equal(film(chat({ mediaWidthPx: 90, mediaHeightPx: 160 }, 'image')), '', 'a photo has no film')
})

test('a channel\'s video: the same box while it is asked for and when its address is here — nothing of it changes but the address', () => {
  const size = { width: 1080, height: 1920, blur: `data:image/jpeg;base64,${thumb}` }
  const asked = film(channel(size, null)), here = film(channel(size, { status: 'ready', url: 'morse://app/__media/x' }))
  assert.match(poster(asked), /width="1080" height="1920"/)
  assert.match(here, / src="morse:\/\/app\/__media\/x"/); assert.doesNotMatch(here, / controls=/, 'its first frame is not here yet')
  assert.equal(here.replace(/ src="[^"]*"/, ''), asked)
  const pictured = film(channel({ ...size, picture: { status: 'ready', url: 'morse://app/__image/first' } }, null))
  assert.match(pictured, /__image\/first.*base64/, 'the post\'s own first frame, the blurred one under it')
  assert.doesNotMatch(film(channel({ ...size, picture: { status: 'held', url: null } }, null)), /null/)
})

test('one that cannot be opened is its words alone, as before', () => {
  const html = channel({ width: 1080, height: 1920 }, { status: 'error', message: '열 수 없습니다' })
  assert.equal(film(html), ''); assert.match(html, /role="alert"[^>]*><p>열 수 없습니다/); assert.doesNotMatch(html, /role="status"/)
})

test('the bar and the film come with the first frame, and no viewer draws a <video> of its own', () => {
  const source = readFileSync('src/renderer/src/media/viewer-video.tsx', 'utf8')
  assert.match(source, /controls=\{shown\}/); assert.match(source, /onLoadedData=\{event => \{ setShown\(true\)/)
  assert.match(source, /poster=\{!shown && size \? /, 'a poster left on would hide the first frame until it plays')
  for (const file of ['src/renderer/src/media/media-viewer.tsx', 'src/renderer/src/channels/channel-media-viewer.tsx']) {
    const viewer = readFileSync(file, 'utf8')
    assert.doesNotMatch(viewer, /<video\b/, file); assert.match(viewer, /<(ViewerVideo|ChatVideo) key=\{(requestId|selectionId)\}/, `${file}: one per opening`)
  }
})
