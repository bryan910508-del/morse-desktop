import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as forward from '../../src/shared/forward'
import { decodeDialog, decodeMessage, documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { canApplyAction } from '../../src/main/messaging/message-actions'

// #149 (review 12-01 17:5x, 1-07): a forwarded message offers no «수정» — tdesktop HistoryItem::canBeEdited is false for an
// item with HistoryMessageForwarded (history_item.cpp:3408-3415 @42f8a36d4), Telegram-Android canEditMessage for
// isForwardedMessage (MessageObject.java:11671), with no exception (Saved Messages and one's own channel too). Morse
// opened it in a chat and in an inquiry room, so the text under a «Forwarded from» header could be changed (server review
// P2-2). A copy sent without the names has no forwardInfo — a message of one's own — and is edited as before.
const forwardedCopy = (forward as unknown as { forwardedCopy?(message: { forward?: unknown }): boolean }).forwardedCopy
const s = (stringValue: string) => ({ stringValue })
const room = (): FirestoreDocument => ({ name: `${documents}/chats/g1`, updateTime: { seconds: '5', nanos: 0 }, createTime: { seconds: '1', nanos: 0 },
  fields: { type: s('group'), title: s('그룹'), participantUids: { arrayValue: { values: [s('me'), s('ann')] } },
    participantInfo: { mapValue: { fields: { me: { mapValue: { fields: { displayName: s('나') } } }, ann: { mapValue: { fields: { displayName: s('안나') } } } } } },
    lastMessageAt: { timestampValue: { seconds: '1790000000', nanos: 0 } } } } as unknown as FirestoreDocument)
const header = { forwardInfo: { mapValue: { fields: { fromUid: s('uid_original_1'), fromName: s('전영찬'), v: { integerValue: '1' } } } } }
const message = (id: string, extra: Record<string, unknown> = {}): FirestoreDocument => ({ name: `${documents}/chats/g1/messages/${id}`, updateTime: { seconds: '6', nanos: 0 },
  fields: { senderId: s('me'), type: s('text'), text: s('글'), status: s('sent'), chatId: s('g1'), createdAt: { timestampValue: { seconds: '1790000000', nanos: 0 } }, ...extra } } as unknown as FirestoreDocument)

test('F-1 a message with a «Forwarded from» header is a forwarded copy; one without is not', () => {
  assert.equal(typeof forwardedCopy, 'function', 'forwardedCopy')
  assert.equal(forwardedCopy!({ forward: { fromName: '전영찬', date: null, hidden: false } }), true)
  assert.equal(forwardedCopy!({ forward: { fromName: '', date: null, hidden: true } }), true, 'a hidden sender is still forwarded')
  assert.equal(forwardedCopy!({}), false)
})

test('F-2 main takes no edit of a forwarded message; its delete, and an edit of a plain one, go as before', () => {
  const read = decodeDialog(room(), 'me')
  const plain = decodeMessage(message('m1'), read)!, forwarded = decodeMessage(message('m2', header), read)!
  assert.ok(forwarded.forward, 'the header is read')
  assert.equal(canApplyAction({ kind: 'edit' }, plain, read), true)
  assert.equal(canApplyAction({ kind: 'edit' }, forwarded, read), false)
  assert.equal(canApplyAction({ kind: 'delete' }, forwarded, read), true)
})

test('F-3 the chat menu, ↑ for the last message and the inquiry room offer no «수정» for a forwarded one; main refuses it', () => {
  const history = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(history, /mutable && own && message\.kind === 'text' && !message\.note && !forwardedCopy\(message\) \? \{ label: tr\('편집'\)/)
  assert.match(history, /entry\.own && entry\.message\.kind === 'text' && !entry\.message\.note && !forwardedCopy\(entry\.message\) && canMutate\(entry\.message, dialog\)/)
  const inquiry = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(inquiry, /item\.own && item\.kind === 'text' && !forwardedCopy\(item\) && ready \? \{ label: tr\('편집'\)/)
  const main = readFileSync('src/main/accounts/channel-inquiries.ts', 'utf8')
  assert.match(main, /if \(!item \|\| !item\.own \|\| item\.kind !== 'text' \|\| forwardedCopy\(item\)\) throw/)
})
