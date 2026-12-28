import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { controller } from '../../src/renderer/src/app/ui'
import { deleteMessage, overlayMessage, reconcileActions, reconcileMessages } from '../../src/renderer/src/history/message-overlay'
import type { ChatMessage } from '../../src/shared/model'
import type { MessageActionItem } from '../../src/shared/message-actions'

// #934: a message deleted here, whose delete still waits (no network, a slow answer), stays gone when its room is left and opened again, and when the app is
// started again. The window took a page that was not there yet — empty while it loads, or the one kept from before — for «the copy is gone», let go of the
// hiding, and the message came back with the server's page until the delete landed.
const dismissed: string[] = []
;(globalThis as unknown as { window: unknown }).window = { morse: { mutateMessage: async () => {}, dismissMessageAction: async (_uid: string, _chat: string, id: string) => { dismissed.push(id) } } }
const message = (chatId: string, at: number): ChatMessage => ({ id: `m${at}`, chatId, senderId: 'me', text: 'hello', version: '1:0', position: { seconds: at, nanoseconds: 0, id: `m${at}` } }) as unknown as ChatMessage
const item = (messageId: string, patch: Partial<MessageActionItem> = {}): MessageActionItem => ({ id: `a-${messageId}`, messageId, kind: 'delete', preview: '', state: 'queued', reason: '', busy: false, ...patch })
const actions = (revision: number, items: MessageActionItem[]): Parameters<typeof reconcileActions>[2] => ({ revision, ready: true, message: '', items })

test('a room opened again before its messages come keeps the waiting delete gone', async () => {
  const old = message('c1', 4), gone = message('c1', 5)
  await deleteMessage('me', gone)
  reconcileMessages('me', 'c1', [], false, false); assert.equal(overlayMessage('me', gone), null, 'empty, still loading')
  reconcileMessages('me', 'c1', [old], false, false); assert.equal(overlayMessage('me', gone), null, 'the page kept from before, or the list\'s last line')
  reconcileMessages('me', 'c1', [old, gone], false, true); assert.equal(overlayMessage('me', gone), null, 'the server\'s page while the delete waits')
  reconcileMessages('me', 'c1', [old], false, true); assert.equal(overlayMessage('me', gone), gone, 'landed: nothing is hidden any more')
  // The room's only message: gone from a current page that is empty.
  const only = message('c2', 1); await deleteMessage('me', only)
  reconcileMessages('me', 'c2', [], false, true); assert.equal(overlayMessage('me', only), only)
})

test('the history says which page is current: one that loads, failed or was kept is not', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /reconcileMessages\(accountUid, chatId, history\.messages, history\.newerAvailable, history\.status === 'ready' && !history\.kept\)/)
})

test('after the app is started again, a delete still in the queue hides its message from the first page on', () => {
  const gone = message('c3', 5), sure = message('c3', 6), other = message('c3', 7)
  reconcileActions('me', 'c3', actions(1, [item('m5'), item('m6', { state: 'uncertain', busy: true }), item('m7', { kind: 'reaction' })]))
  for (const page of [[], [message('c3', 4), gone, sure, other]]) reconcileMessages('me', 'c3', page, false, true)
  assert.deepEqual([gone, sure, other].map(one => overlayMessage('me', one)), [null, null, other], 'where it stands is not known, so no page lets go of it')
  // Sent, the queue has it no more and neither has the room.
  reconcileActions('me', 'c3', actions(2, [])); assert.equal(overlayMessage('me', gone), null, 'not for the moment between the answer and the page')
})

test('one that the server refused comes back, restored or not', () => {
  const toast = controller.toast, said: string[] = []; controller.toast = (text: string) => { said.push(text) }
  const back = message('c4', 5)
  reconcileActions('me', 'c4', actions(1, [item('m5')])); assert.equal(overlayMessage('me', back), null)
  reconcileActions('me', 'c4', actions(2, [item('m5', { state: 'failed', reason: 'refused' })])); assert.equal(overlayMessage('me', back), back)
  // Already refused when the app starts: never hidden.
  const never = message('c4', 6); reconcileActions('me', 'c4', actions(3, [item('m6', { state: 'failed', reason: 'refused' })])); assert.equal(overlayMessage('me', never), never)
  assert.deepEqual([said, dismissed], [['refused', 'refused'], ['a-m5', 'a-m6']]); controller.toast = toast
})
