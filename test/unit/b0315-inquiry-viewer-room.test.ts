import assert from 'node:assert/strict'
import { test } from 'node:test'
import './b384-dom-stub'
import type { ReactElement } from 'react'
import { showMediaViewer, type ViewerRoom } from '../../src/renderer/src/media/media-viewer'
import { desktop } from '../../src/renderer/src/app/store'
import { controller, ui } from '../../src/renderer/src/app/ui'
import type { ChatMessage, DesktopSnapshot } from '../../src/shared/model'
import { mounted, settle } from './mounted'

// Review 12-24 18:53: a photo opened from a channel's 1:1 inquiry. The name above it went to openChat with the inquiry's id — a chat there is none of,
// leaving the inquiry — and a forward did not say the message is of an inquiry, as its bubble's menu does.
const never = new Promise<never>(() => {})
;(globalThis as unknown as { window: Record<string, unknown> }).window.morse = { openMedia: () => never, closeMedia: async () => {}, photoPreview: () => never, cancelMedia: async () => {} }
desktop.replace({ revision: 1, activeAccountUid: 'me', dialogs: [], openDialogs: [], channelOperations: [], preferences: { autoDownloadPhotos: {}, autoDownloadVideos: {} } } as unknown as DesktopSnapshot)
const message = { id: 'm', version: 'v', kind: 'image', text: '', position: { seconds: '1', nanoseconds: 0 }, serverConfirmed: true, readEligible: true, mediaMetadata: {}, attachments: [{ index: 0, kind: 'image', available: true, name: 'a' }] } as unknown as ChatMessage
const opened: string[] = []
Object.assign(controller, { openChatAt: (_uid: string, chatId: string, id: string) => { opened.push(`chat ${chatId} ${id}`) } })
function viewer(room?: ViewerRoom) {
  showMediaViewer('me', 'inq', message, 0, '상대', undefined, undefined, room)
  let closed = 0
  const view = mounted((ui().layers.at(-1)!.render(() => { closed++ }) as ReactElement<{ children: ReactElement }>).props.children)
  return { view, closed: () => closed }
}

test('from an inquiry the name goes to the message in the inquiry, and a forward says where it is from', async () => {
  const shown: string[] = [], room: ViewerRoom = { show: item => { shown.push(item.id) }, origin: { kind: 'inquiry', inquiryId: 'inq' } }
  const one = viewer(room); one.view.press('대화에서 보기')
  assert.deepEqual(shown, ['m']); assert.deepEqual(opened, []); assert.equal(one.closed(), 1); one.view.end()
  const two = viewer(room); two.view.press('전달'); await settle()
  const box = ui().layers.at(-1)!.render(() => {}) as ReactElement<{ items: unknown }>
  assert.deepEqual((box.props.items as { origin: unknown }).origin, { kind: 'inquiry', inquiryId: 'inq' }); assert.equal(two.closed(), 1); two.view.end()
})

test('from a chat both are as they were', async () => {
  const one = viewer(); one.view.press('대화에서 보기'); assert.deepEqual(opened, ['chat inq m']); one.view.end()
  const two = viewer(); two.view.press('전달'); await settle()
  const box = ui().layers.at(-1)!.render(() => {}) as ReactElement<{ items: unknown }>
  assert.deepEqual((box.props.items as { origin: unknown }).origin, { kind: 'chat' }); two.view.end()
})
