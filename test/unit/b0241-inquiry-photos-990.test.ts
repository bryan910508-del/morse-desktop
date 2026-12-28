import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import type { ReactElement } from 'react'
import { useInquiryStrip } from '../../src/renderer/src/channels/inquiry-strip'
import { showMediaViewer, type ViewerRemoval, type ViewerRoom } from '../../src/renderer/src/media/media-viewer'
import { desktop } from '../../src/renderer/src/app/store'
import { ui } from '../../src/renderer/src/app/ui'
import type { MediaStripFeed } from '../../src/shared/media-strip'
import type { ChatMessage, DesktopSnapshot } from '../../src/shared/model'
import { mounted } from './mounted'

// #990 (user 12-26 «묶여있는거 아니더라도 전에 보냈던 사진들로 계속 넘어가는거»): a photo opened in a channel's inquiry room stopped at
// its own message, where a chat's goes on through the room's photos and videos. It goes on through what this device has of the
// room; past that nothing is read — the server gives no way to.
const never = new Promise<never>(() => {}), asked: string[] = []
;(globalThis as unknown as { window: Record<string, unknown> }).window.morse = { openMedia: () => never, closeMedia: async () => {}, photoPreview: () => never, cancelMedia: async () => {}, openRoomMedia: () => { asked.push('read'); return never }, closeRoomMedia: async () => {} }
desktop.replace({ revision: 1, activeAccountUid: 'me', dialogs: [], openDialogs: [], channelOperations: [], preferences: { autoDownloadPhotos: {}, autoDownloadVideos: {} } } as unknown as DesktopSnapshot)
const of = (id: string, at: number, kind = 'image'): ChatMessage => ({ id, version: 'v', kind, state: 'sent', text: '', position: { seconds: String(at), nanoseconds: 0 }, serverConfirmed: true, readEligible: true, mediaMetadata: {},
  attachments: kind === 'text' ? [] : [{ index: 0, kind, available: true, name: id }] }) as unknown as ChatMessage
const row = (id: string, at: number, own: boolean, kind?: string) => ({ item: { own }, message: of(id, at, kind) })
const rows = [row('p1', 1, false), row('t', 2, true, 'text'), row('p2', 3, true), row('v', 4, false, 'video')]
function stripOf(hasMore: boolean): MediaStripFeed {
  let feed!: MediaStripFeed
  const Panel = (): null => { feed = useInquiryStrip(rows, { title: '채널', hasMore, newerAvailable: false, status: 'ready' }); return null }
  mounted({ type: Panel, props: {} }); return feed
}
const viewer = (feed: MediaStripFeed, removal?: ViewerRemoval, room?: ViewerRoom) => {
  showMediaViewer('me', 'inq', rows[2]!.message, 0, '나', feed, removal, room)
  return mounted((ui().layers.at(-1)!.render(() => {}) as ReactElement<{ children: ReactElement }>).props.children)
}

test('#990 the inquiry room gives the viewer its photos and videos, with whose they are', () => {
  const feed = stripOf(false)
  assert.deepEqual(feed.get().map(entry => [entry.message.id, entry.sender]), [['p1', '채널'], ['t', '나'], ['p2', '나'], ['v', '채널']])
  assert.equal(feed.partial, false); assert.deepEqual(feed.reaches, { older: true, newer: true })
  assert.deepEqual([stripOf(true).partial, stripOf(true).reaches.older], [true, false])
})

test('#990 it goes on both ways, says how many only when they are all here, and reads nothing from the server', () => {
  const removed: string[] = [], shown: string[] = []
  const view = viewer(stripOf(false), { removable: () => true, remove: message => { removed.push(message.id) } }, { show: message => { shown.push(message.id) }, origin: { kind: 'inquiry', inquiryId: 'inq' } })
  assert.match(view.text, /2 \/ 3/)
  view.press('이전'); assert.match(view.text, /1 \/ 3/); assert.match(view.text, /채널/)
  view.press('대화에서 보기'); assert.deepEqual(shown, ['p1'], 'the one on screen')
  view.end()
  const part = viewer(stripOf(true)); assert.doesNotMatch(part.text, /2 \/ 3/); part.press('다음'); part.end()
  assert.deepEqual(asked, [])
})

test('#990 the room\'s «삭제» and «대화에서 보기» are of the message on screen, not of the one first opened', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /removable: shown => ready && items\.some\(one => one\.id === shown\.id && !one\.system\), remove: shown => \{ void remove\(items\.filter\(one => one\.id === shown\.id\)\) \}/)
  assert.match(panel, /show: shown => \{ showMessage\(shown\.id\); mark\(shown\.id\) \}/)
})
