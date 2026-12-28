import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChatMessage, DialogSummary } from '../../src/shared/model'
import type { MessageActionsSnapshot } from '../../src/shared/message-actions'
import { deleteMessage, editMessage, overlayMessage, reconcileActions, reconcileMessages, toggleReaction } from '../../src/renderer/src/history/message-overlay'
import { dialogFlags, pinRank, pinUnsettled, reconcileDialogs, setPinned, setPinOrder, setUnread, shownUnreadCount } from '../../src/renderer/src/dialogs/dialog-overrides'

// Self-reading 12-25: two accounts of one computer in the same room. What one of them asked for and still waits — a delete, an edit, a reaction, a pin, an
// unread mark — was kept under the room and the message alone, so after a change of account the other one saw it as its own: a message gone, a heart it never
// gave (and its next press took one away), a chat pinned. It is the asking account's, as in tdesktop, where each session has its own data.
;(globalThis as unknown as { window: unknown }).window = { morse: { mutateMessage: async () => {}, setDialogPin: async () => {}, setManualUnread: async () => {}, setDialogPinOrder: async () => {} } }
const message = (id: string, senderId = 'one'): ChatMessage => ({ id, chatId: 'both', senderId, text: 'hello', version: '1:0', position: { seconds: 5, nanoseconds: 0, id }, reactions: [] }) as unknown as ChatMessage
const dialog = (patch: Partial<DialogSummary> = {}): DialogSummary => ({ id: 'both', kind: 'group', version: '1:0', pinVersion: '', pinned: false, pinRank: 0, unreadCount: 0, markedUnread: false, ...patch }) as unknown as DialogSummary
const actions = (items: unknown[]): MessageActionsSnapshot => ({ revision: 1, ready: true, message: '', items }) as unknown as MessageActionsSnapshot

test('what one account waits for is not drawn for the other in the same room', async () => {
  const gone = message('m1'), words = message('m2'), heart = message('m3', 'other')
  await deleteMessage('one', gone); await editMessage('one', words, 'new words'); await toggleReaction('one', heart, '❤️')
  assert.deepEqual([overlayMessage('one', gone), overlayMessage('one', words)?.text, overlayMessage('one', heart)?.reactions.length], [null, 'new words', 1])
  assert.deepEqual([gone, words, heart].map(item => overlayMessage('two', item)), [gone, words, heart], 'the other account sees the room as the server has it')
  // The heart of the other account is its own press: it gives one, and does not take the first one's away.
  await toggleReaction('two', overlayMessage('two', heart)!, '❤️')
  assert.deepEqual(overlayMessage('two', heart)?.reactions.map(item => [item.emoji, item.selected, item.users?.[0]?.uid]), [['❤️', true, 'two']])
  assert.deepEqual(overlayMessage('one', heart)?.reactions.map(item => item.users?.[0]?.uid), ['one'], 'and neither takes the other\'s place')
  // The other account's page says nothing of what the first one waits for.
  reconcileMessages('two', 'both', [], false, true)
  assert.equal(overlayMessage('one', gone), null)
})

test('a delete left in the queue from before the app was started is that account\'s', () => {
  const gone = message('m9')
  reconcileActions('one', 'both', actions([{ id: 'a9', messageId: 'm9', kind: 'delete', preview: '', state: 'queued', reason: '', busy: false }]))
  assert.deepEqual([overlayMessage('one', gone), overlayMessage('two', gone)], [null, gone])
})

test('a pin, an order and an unread mark asked for by one account stay out of the other\'s list', async () => {
  await setPinned('one', dialog(), true); await setUnread('one', dialog(), true)
  assert.deepEqual([dialogFlags('one', dialog()), shownUnreadCount('one', dialog()), pinUnsettled('one', dialog())], [{ pinned: true, unread: 0, marked: true }, 1, true])
  assert.deepEqual([dialogFlags('two', dialog()), shownUnreadCount('two', dialog()), pinUnsettled('two', dialog())], [{ pinned: false, unread: 0, marked: false }, 0, false])
  const row = dialog({ pinned: true, pinRank: 3, pinVersion: '4:0' })
  await setPinOrder('one', [{ dialog: row, rank: 9 }])
  assert.deepEqual([pinRank('one', row), pinRank('two', row)], [9, 3])
  // The other account's list, where the room is not pinned, ends nothing of the first one's.
  reconcileDialogs('two', [dialog()])
  assert.deepEqual([dialogFlags('one', dialog()).pinned, pinRank('one', row)], [true, 9])
})
