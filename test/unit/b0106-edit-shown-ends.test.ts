import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { editMessage, overlayMessage, reconcileActions, reconcileMessages } from '../../src/renderer/src/history/message-overlay'
import type { MessageActionItem } from '../../src/shared/message-actions'
import type { ChatMessage } from '../../src/shared/model'

// The two phones' reviews of 12-25 (Android 1.0.43, «the words in the server's answer», case 2), the same here: an edit taken by the server while its room was
// left, and set back to the old words on another device, was drawn over the message until the app was opened again — its words never differ from those it was
// made over (#456). Once the queue has no more of it, the message as it is now is what is shown.
const asked: string[] = []
;(globalThis as unknown as { window: unknown }).window = { morse: { mutateMessage: async (_uid: string, _chat: string, request: { id: string }) => { asked.push(request.id) } } }
const message = (chatId: string, version: string, text = 'first'): ChatMessage => ({ id: 'm1', chatId, senderId: 'me', kind: 'text', text, version, attachments: [], position: { seconds: 1, nanoseconds: 0, id: 'm1' } }) as unknown as ChatMessage
const actions = (revision: number, items: MessageActionItem[], ready = true): Parameters<typeof reconcileActions>[2] => ({ revision, ready, message: '', items })
const waiting = (id: string): MessageActionItem => ({ id, messageId: 'm1', kind: 'edit', preview: '', state: 'queued', reason: '', busy: false })
const shown = (now: ChatMessage): string | undefined => overlayMessage('me', now)?.text

test('an edit that is over gives way to the message set back to its old words elsewhere, a moment after', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 })
  try {
    const before = message('c1', 'v1'), back = message('c1', 'v3'); await editMessage('me', before, 'mine'); const id = asked.at(-1)!
    reconcileActions('me', 'c1', actions(1, [waiting(id)])); mock.timers.tick(60_000)
    assert.equal(shown(back), 'mine', 'still waiting: a reaction moved the message, as before (#456)')
    // Not connected, the queue says nothing.
    reconcileActions('me', 'c1', actions(2, [], false)); mock.timers.tick(60_000); assert.equal(shown(back), 'mine')
    // Over: the listen may still be behind the answer, so not at once.
    reconcileActions('me', 'c1', actions(3, [])); reconcileMessages('me', 'c1', [back]); assert.equal(shown(back), 'mine')
    mock.timers.tick(5000); assert.equal(shown(before), 'mine', 'the message has not moved: the room is still behind'); assert.equal(shown(back), 'first')
    reconcileMessages('me', 'c1', [back]); assert.equal(shown(before), 'first', 'and it is let go of')
  } finally { mock.timers.reset() }
})

test('asked for before the queue had it, or edited again: only the one that is over', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 })
  try {
    const before = message('c2', 'v1'), moved = message('c2', 'v2'); await editMessage('me', before, 'mine')
    reconcileActions('me', 'c2', actions(1, [])); mock.timers.tick(1000); reconcileActions('me', 'c2', actions(2, [waiting(asked.at(-1)!)])); mock.timers.tick(60_000)
    assert.equal(shown(moved), 'mine', 'a snapshot from before it was put in the queue does not end it')
    reconcileActions('me', 'c2', actions(3, [])); await editMessage('me', { ...before, text: 'mine' }, 'mine, twice'); reconcileActions('me', 'c2', actions(4, [waiting(asked.at(-1)!)])); mock.timers.tick(60_000)
    assert.equal(shown({ ...moved, text: 'mine' }), 'mine, twice')
  } finally { mock.timers.reset() }
})
