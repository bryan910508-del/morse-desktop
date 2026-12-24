import assert from 'node:assert/strict'
import { test } from 'node:test'
import { forwardPreviewBase } from '../../src/shared/forward-draft'
import { forwardHeaderShown } from '../../src/main/storage/forward-media-table'
import type { ChatMessage } from '../../src/shared/model'

// Review 21:1x (Android's cross-check of d56b0ec): the server writes no «Forwarded from» header for one's own message
// forwarded out of Saved Messages (talky-shared/morse-forward-info.js:84-85 — Telegram's computeDropForwardedInfo,
// tdesktop history_item.cpp:4022-4027); a message there that was itself forwarded keeps the header it copies (:83). The
// options box's preview and the bubble still on its way show what the server's copy will.
const note = (extra: Partial<ChatMessage> = {}): ChatMessage => ({ id: 'n1', chatId: 'memo_me', senderId: 'me', kind: 'text', text: '메모',
  position: { seconds: 1, nanoseconds: 0, id: 'n1' }, serverConfirmed: true, encrypted: false, readEligible: true, state: 'sent', edited: false, version: '1:0',
  system: false, reactions: [], ...extra })

test('preview: one\'s own note out of Saved Messages has no header; elsewhere, or a forwarded note, keeps it', () => {
  assert.equal(forwardPreviewBase(note(), 'me', '나', 0).forward, undefined)
  assert.equal(forwardPreviewBase(note({ chatId: 'chat1' }), 'me', '김', 0).forward?.fromName, '김', 'my message in another chat is named')
  assert.equal(forwardPreviewBase(note({ chatId: 'memo_other', senderId: 'other' }), 'me', '남', 0).forward?.fromName, '남', 'not my Saved Messages')
  const kept = { fromUid: 'u2', fromName: '처음', date: 5, hidden: false }
  assert.deepEqual(forwardPreviewBase(note({ forward: kept }), 'me', '나', 0).forward, kept, 'a note that was a forward keeps the header it copies')
})

const wire = (roomId: string) => ({ id: 'c1', chatId: 't', senderId: 'me', type: 'text', text: 'x', isSilent: false, isEncrypted: false, protocolVersion: 3,
  isForwarded: true as const, forwardSource: { kind: 'chat', roomId, messageId: 'n1' } })
test('the bubble on its way: no «전달된 메시지» for a copy out of my Saved Messages; a copy from elsewhere keeps it', () => {
  assert.equal(forwardHeaderShown(wire('memo_me'), 'op'), false)
  assert.equal(forwardHeaderShown(wire('chat1'), 'op'), true)
  assert.equal(forwardHeaderShown(wire('memo_other'), 'op'), true)
})
