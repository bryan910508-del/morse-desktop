import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { inquiryChatMessage, type InquiryMessageItem } from '../../src/shared/channel-inquiries'
import { canForwardText } from '../../src/shared/forward'

// Review 12-22 21:2x: a raw `__TALKY_MEMO__:{…}` in a bubble. Every app draws an old memo-room note as a note only in
// the memo room (Desktop message.tsx, iOS MorseChatUIKitNativeBubbleRow memoContentRow gated on memo_); outside it the
// three show the text as it is. What carried one out of the memo room was Desktop's forward, which sent the wire on —
// Android forwards no app wire (TextForwardPolicy.text: !startsWith("__TALKY_") && !startsWith("__MORSE_")).
const text = (value: string): InquiryMessageItem => ({ id: 'm1', own: true, senderType: 'subscriber', kind: 'text', text: value, label: '',
  createdAt: 1_700_000_000_000, edited: false, version: '1700000000:0' })

test('an app wire is not forwarded, as Android forwards none: a memo note, or any other __TALKY_ / __MORSE_ text', () => {
  for (const wire of ['__TALKY_MEMO__:{"t":"장보기","b":"우유"}', '__TALKY_ANYTHING', '__MORSE_CARD__:{}'])
    assert.equal(canForwardText(inquiryChatMessage(text(wire), 'c1')), false, wire)
  for (const words of ['장보기', 'see __TALKY_MEMO__ here', '_TALKY_'])
    assert.equal(canForwardText(inquiryChatMessage(text(words), 'c1')), true, words)
})

test('a memo note is drawn as a note in the memo room only, as iOS draws it', () => {
  assert.match(readFileSync('src/renderer/src/history/message.tsx', 'utf8'), /const memo = plainText && chatId\.startsWith\('memo_'\) \? decodeMemoNote\(message\.text\) : null/)
})
