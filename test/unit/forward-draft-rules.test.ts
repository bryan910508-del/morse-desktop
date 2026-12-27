import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as draft from '../../src/shared/forward-draft'
import { forwardBatchRequest } from '../../src/shared/forward-batch'
import { forwardRequest } from '../../src/shared/forward'

// F-forward (contracts/F-forward-draft.md «검토 정함 2», reports/desktop/2026-11-18-f-forward-fill.md): a forward into one
// chat opens that chat with the forward in its field, and the person sends it (tdesktop window_peer_menu.cpp:3532-3563 →
// MainWidget::setForwardDraft, mainwidget.cpp:600-625). Several chats, Saved Messages from elsewhere and the inquiry rooms
// are sent at once, as before.
const saved = 'memo_me'
const choice = (chats: string[], extra: Partial<Parameters<typeof draft.forwardOpensDraft>[0]> = {}) =>
  draft.forwardOpensDraft({ chats, rooms: 0, savedId: saved, sourceChatId: 'chat-a', fromInquiry: false, ...extra })

test('one chat opens the forward in its field; Saved Messages, several chats and rooms send at once', () => {
  assert.equal(choice(['chat-b']), true, 'another chat')
  assert.equal(choice(['chat-a']), true, 'the chat the messages are in (setForwardDraft is the same there)')
  assert.equal(choice([saved]), false, 'Saved Messages from elsewhere — ForwardToSelf (window_peer_menu.cpp:3536-3541)')
  assert.equal(choice([saved], { sourceChatId: saved }), true, 'Saved Messages from Saved Messages is a chat like any other')
  assert.equal(choice(['chat-b', 'chat-c']), false, 'several — DefaultForwardCallback (:3591)')
  assert.equal(choice(['chat-b'], { rooms: 1 }), false, 'a chat and an inquiry room are several')
  assert.equal(choice([], { rooms: 1 }), false, 'an inquiry room is sent to (review 00:0x decision 1)')
  // The source of an inquiry room is read only while that room is open, so its forward cannot wait in another chat.
  assert.equal(choice(['chat-b'], { fromInquiry: true }), false, 'from an inquiry room')
})

test('the options are tdesktop\'s three: names kept, names dropped, names and captions dropped', () => {
  // history_view_draft_options.cpp:1020-1024 and :1043-1047.
  assert.equal(draft.dropAfterNames(null), 'names')
  assert.equal(draft.dropAfterNames('names'), null)
  assert.equal(draft.dropAfterNames('namesAndCaptions'), null, 'showing the names shows the captions too')
  assert.equal(draft.dropAfterCaptions(null), 'namesAndCaptions', 'hiding the captions hides the names')
  assert.equal(draft.dropAfterCaptions('names'), 'namesAndCaptions')
  assert.equal(draft.dropAfterCaptions('namesAndCaptions'), 'names', 'showing the captions keeps the names hidden')
  assert.equal(draft.forwardDrop(undefined), null)
  assert.equal(draft.forwardDrop('names'), 'names')
  assert.throws(() => draft.forwardDrop('captions'))
})

const item = (sender: string, kind: draft.ForwardDraftItem['kind'] = 'text', text = '안녕', caption = ''): draft.ForwardDraftItem => ({ sender, kind, text, caption })
test('the field\'s bar says whose messages and what they are (ForwardPanel::updateTexts)', () => {
  const one = draft.forwardDraftView('chat-b', 'chat-a', 1, [item('민수', 'text', '첫 줄\n둘째 줄')], null)
  assert.deepEqual([one.from, one.text, one.count, one.senders, one.captions], ['민수', '첫 줄 둘째 줄', 1, 1, 0])
  assert.equal(draft.forwardDraftView('c', 'a', 1, [item('민수'), item('지영')], null).from, '민수, 지영')
  assert.equal(draft.forwardDraftView('c', 'a', 1, [item('민수'), item('지영'), item('민수'), item('철수')], null).from, '민수 외 2명')
  assert.equal(draft.forwardDraftView('c', 'a', 1, [item('민수'), item('지영')], null).text, '전달할 메시지 2개')
  assert.equal(draft.forwardDraftView('c', 'a', 1, [item('민수')], 'names').from, '보낸 이 이름 숨김')
  const photo = [item('민수', 'image', '', '바다')]
  assert.equal(draft.forwardDraftView('c', 'a', 1, photo, null).text, '바다')
  assert.equal(draft.forwardDraftView('c', 'a', 1, photo, null).captions, 1)
  assert.equal(draft.forwardDraftView('c', 'a', 1, photo, 'namesAndCaptions').text, '사진', 'a caption dropped is not shown')
  assert.equal(draft.forwardDraftView('c', 'a', 1, [item('민수', 'video')], null).text, '동영상')
})

test('a draft names one to a hundred messages of one chat, never an inquiry room\'s', () => {
  const source = (messageId: string, chatId = 'chat-a') => ({ chatId, messageId, version: '1:0' })
  assert.deepEqual(draft.forwardDraftSources([source('m1'), source('m2')]).map(value => value.messageId), ['m1', 'm2'])
  assert.throws(() => draft.forwardDraftSources([]))
  // #53 ⑤ (12-01 11:0x ③): a hundred, as one forward takes (was ten).
  assert.equal(draft.forwardDraftSources(Array.from({ length: 100 }, (_, index) => source(`m${index}`))).length, 100)
  assert.throws(() => draft.forwardDraftSources(Array.from({ length: 101 }, (_, index) => source(`m${index}`))))
  assert.throws(() => draft.forwardDraftSources([source('m1'), source('m1')]))
  assert.throws(() => draft.forwardDraftSources([source('m1'), source('m2', 'chat-b')]))
  assert.throws(() => draft.forwardDraftSources([source('m1', 'sub_inq_x')]))
})

test('a request carries the option only when names are dropped, so every earlier request keeps its identity', () => {
  const sources = [{ chatId: 'chat-a', messageId: 'm1', version: '1:0' }]
  assert.equal('drop' in forwardBatchRequest({ id: 'f1', sources, targets: [{ chatId: 'chat-b', messageIds: ['n1'] }] }), false)
  assert.equal(forwardBatchRequest({ id: 'f1', sources, targets: [{ chatId: 'chat-b', messageIds: ['n1'] }], drop: 'namesAndCaptions' }).drop, 'namesAndCaptions')
  assert.throws(() => forwardBatchRequest({ id: 'f1', sources, targets: [{ chatId: 'chat-b', messageIds: ['n1'] }], drop: 'all' }))
  assert.equal('drop' in forwardRequest({ id: 'f2', source: sources[0], targets: [{ chatId: 'chat-b', messageId: 'n1' }] }), false)
  assert.equal(forwardRequest({ id: 'f2', source: sources[0], targets: [{ chatId: 'chat-b', messageId: 'n1' }], drop: 'names' }).drop, 'names')
})

test('the field shows one bar: editing, then a reply, then the forward; Escape takes them away in that order', () => {
  // tdesktop: the bar above the field is the edit's, else the reply's, else the forward's; cancelFieldAreaState
  // (history_widget.cpp:10822-10836) cancels the edit, then the reply, then the forward.
  assert.equal(draft.composeBar({ editing: true, reply: true, forward: true }), 'edit')
  assert.equal(draft.composeBar({ editing: false, reply: true, forward: true }), 'reply')
  assert.equal(draft.composeBar({ editing: false, reply: false, forward: true }), 'forward')
  assert.equal(draft.composeBar({ editing: false, reply: false, forward: false }), null)
})
