import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import { AccountSession } from '../../src/main/accounts/session'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import { controller } from '../../src/renderer/src/app/ui'
import { askRemoveMessages, messageRemovable } from '../../src/renderer/src/history/history-widget'
import { overlayMessage, reconcileMessages } from '../../src/renderer/src/history/message-overlay'
import type { ChatMessage, DialogSummary } from '../../src/shared/model'
import { mounted, settle } from './mounted'

// #804: a photo or a video opened from a person's or a group's «미디어» had no «삭제» in the viewer; it has the room's own now, with the room's question
// (tdesktop OverlayWidget::deleteMedia, media_view_overlay_widget.cpp:3609-3660, asks the same wherever the viewer was opened from).
const room = (over: Partial<DialogSummary> = {}): DialogSummary => ({ id: 'room', kind: 'direct', title: '상대', ...over }) as unknown as DialogSummary
const photo = (id: string, seconds: number, senderId = 'me'): ChatMessage => ({ id, chatId: 'room', senderId, kind: 'image', text: '', version: 'v1', serverConfirmed: true, state: 'sent',
  position: { seconds, nanoseconds: 0, id }, reactions: [], attachments: [] }) as unknown as ChatMessage
type Row = { label: string; choose(): void } | false | null
// The question as it would be drawn: its rows, and what choosing one does.
async function asked(run: () => Promise<void>): Promise<{ labels: string[]; choose(label: string): void }> {
  const before = controller.showLayer; let rows: Row[] = []
  Object.assign(controller, { showLayer: (render: (close: () => void) => unknown) => { rows = (mounted(render(() => {})).all.find(each => Array.isArray(each.props.rows))?.props.rows ?? []) as Row[]; return '' } })
  try { void run(); await settle() } finally { Object.assign(controller, { showLayer: before }) }
  const real = rows.filter((row): row is Exclude<Row, false | null> => Boolean(row))
  return { labels: real.map(row => row.label), choose: label => real.find(row => row.label === label)!.choose() }
}
const bridge = (over: Record<string, unknown>): void => { Object.assign(globalThis, { window: Object.assign((globalThis as unknown as { window: object }).window, { morse: over }) }) }

test('the room decides whether it may be deleted, and asks «모두에게» or «나에게만» before anything goes', async () => {
  const sent: string[] = [], hidden: string[][] = []
  bridge({ mutateMessage: async (_uid: string, _chat: string, request: { kind: string; messageId: string }) => { sent.push(`${request.kind} ${request.messageId}`) },
    hideMessages: async (_uid: string, _chat: string, ids: string[]) => { hidden.push(ids); return 'done' } })
  assert.equal(messageRemovable(photo('a', 1), room(), 'me'), true); assert.equal(messageRemovable(photo('a', 1), null, 'me'), false)
  assert.equal(messageRemovable(photo('a', 1, 'other'), room({ kind: 'group', discussion: true } as Partial<DialogSummary>), 'me'), false, 'someone else’s in a channel’s discussion')
  const both = await asked(() => askRemoveMessages('me', room(), [photo('a', 1)]))
  assert.deepEqual(both.labels, ['모두에게 삭제', '나에게만 삭제']); assert.deepEqual([sent, hidden], [[], []], 'nothing before an answer')
  both.choose('나에게만 삭제'); await settle(); assert.deepEqual([sent, hidden], [[], [['a']]])
  const group = await asked(() => askRemoveMessages('me', room({ kind: 'group', createdBy: 'other' }), [photo('b', 2, 'other')]))
  assert.deepEqual(group.labels, ['나에게만 삭제'], 'another member’s, in a group someone else made')
  let chosen = 0
  const everyone = await asked(() => askRemoveMessages('me', room(), [photo('c', 3)], () => { chosen++ })); assert.equal(chosen, 0)
  everyone.choose('모두에게 삭제'); await settle(); assert.deepEqual(sent, ['delete c']); assert.equal(chosen, 1, 'the selection ends once an answer is given')
})

test('deleted for everyone, one older than what the chat has loaded stays gone until it is, and comes back when refused', async () => {
  bridge({ mutateMessage: async () => {} })
  const old = photo('old', 10), late = photo('late', 900), held = [photo('x', 100), photo('y', 200)]
  for (const item of [old, late]) (await asked(() => askRemoveMessages('me', room(), [item]))).choose('모두에게 삭제')
  await settle(); assert.deepEqual([overlayMessage('me', old), overlayMessage('me', late)], [null, null])
  reconcileMessages('me', 'room', held, true); assert.deepEqual([overlayMessage('me', old), overlayMessage('me', late)], [null, null], 'the chat says nothing of what it has not loaded')
  reconcileMessages('me', 'room', held); assert.equal(overlayMessage('me', old), null); assert.equal(overlayMessage('me', late), late, 'the newest are there and it is not: the delete is done')
  reconcileMessages('me', 'room', [photo('w', 5), ...held]); assert.equal(overlayMessage('me', old), old, 'its place is loaded and it is not there')
  bridge({ mutateMessage: async () => { throw new Error('no') } }); const toast = controller.toast; Object.assign(controller, { toast: () => {} })
  try { (await asked(() => askRemoveMessages('me', room(), [old]))).choose('모두에게 삭제'); await settle() } finally { Object.assign(controller, { toast }) }
  assert.equal(overlayMessage('me', old), old)
})

test('main takes it from the list the viewer was opened from, by its version or by what was seen; not from another room, nor locked', () => {
  const doc = { name: `${documents}/chats/room/messages/p1`, updateTime: { seconds: '5', nanos: 0 }, fields: { createdAt: { timestampValue: { seconds: '1750000000', nanos: 0 } }, senderId: { stringValue: 'peer' },
    status: { stringValue: 'sent' }, type: { stringValue: 'text' }, text: { stringValue: '글' } } } as unknown as FirestoreDocument
  const dialog = { summary: { id: 'room', version: '1:0', kind: 'direct', title: 'peer', participantUids: ['me', 'peer'], top: null }, cutoff: null, participantNames: {}, accountUid: 'me' } as unknown as ReadDialog
  const take = (AccountSession.prototype as unknown as { sharedMediaMessage(this: unknown, chatId: string, request: object): ChatMessage | null }).sharedMediaMessage
  const self = (over: object = {}) => ({ locked: false, index: new Map([['room', dialog]]), search: { dialog, mediaDocument: (id: string) => id === 'p1' ? doc : null }, ...over })
  assert.equal(take.call(self(), 'room', { messageId: 'p1', version: '5:0' })?.id, 'p1')
  assert.equal(take.call(self(), 'room', { messageId: 'p1', version: '4:0' }), null); assert.equal(take.call(self(), 'room', { messageId: 'p1', version: '4:0', seen: '다른 글' }), null)
  assert.equal(take.call(self(), 'room', { messageId: 'p2', version: '5:0' }), null); assert.equal(take.call(self({ locked: true }), 'room', { messageId: 'p1', version: '5:0' }), null)
  assert.equal(take.call(self({ search: null }), 'room', { messageId: 'p1', version: '5:0' }), null); assert.equal(take.call(self({ index: new Map([['b', dialog]]) }), 'b', { messageId: 'p1', version: '5:0' }), null)
})

test('the «미디어» list hands the viewer the room’s delete, has it in its own menus, and lets go of what was deleted at once', () => {
  const list = readFileSync('src/renderer/src/info/shared-media.tsx', 'utf8')
  assert.match(list, /removable: \(message: ChatMessage\) => messageRemovable\(message, room\(\), accountUid\), remove: \(message: ChatMessage\) => \{ void askRemoveMessages\(accountUid, room\(\), \[message\]\) \}/)
  assert.equal(list.match(/deleteItem\(accountUid, chatId, message\)/g)?.length, 2, 'a file’s menu; a picture’s and a link’s')
  assert.match(list, /const hits = \(value\?\.hits \?\? \[\]\)\.filter\(hit => hit\.message && overlayMessage\(accountUid, hit\.message\)\)/)
})
