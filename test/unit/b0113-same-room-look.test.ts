import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import './b384-dom-stub'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { serviceDate } from '../../src/renderer/src/app/format'
import { localChatMessage } from '../../src/renderer/src/history/local-media'
import { MessageView, type MessageViewProps } from '../../src/renderer/src/history/message'
import type { LocalOutgoing } from '../../src/shared/delivery'
import { positionAt, type ChatMessage } from '../../src/shared/model'
import { pollMark, pollShares } from '../../src/shared/poll-results'

// The same conversation on the three apps (reports/desktop/2026-12-27-same-room-new.png): the chat drawn as on the phones.
const none = (): void => {}
const message = (more: object): ChatMessage => ({ id: 'm1', chatId: 'c1', senderId: 'peer', senderName: '가람', kind: 'text', text: '글', position: positionAt(1_800_000_000_000), version: '1:0', serverConfirmed: true, encrypted: false, readEligible: true,
  state: 'sent', edited: false, system: false, reactions: [], ...more }) as unknown as ChatMessage
const draw = (shown: ChatMessage, more: Partial<MessageViewProps> = {}): string => renderToStaticMarkup(createElement(MessageView, { accountUid: 'me', chatId: 'c1', message: shown, own: false,
  layout: { date: false, unread: false, top: false, bottom: false, name: false, photo: false, gutter: false, roomOnly: false, direct: true }, read: 'sent', selecting: false, selected: false, highlighted: false, autoTranslate: false,
  onMenu: none, onReply: none, onJumpReply: none, onOpenMedia: none, onToggle: none, onReaction: none, ...more } as unknown as MessageViewProps))
const local = (more: object): LocalOutgoing => ({ id: 'l1', chatId: 'c1', sequence: 1, text: '글', createdAt: 1_800_000_000_000, state: 'queued', reason: '', busy: true, ...more }) as LocalOutgoing
const drawLocal = (item: LocalOutgoing): string => draw(localChatMessage(item, 'me'), { own: true, outgoing: { item, onMenu: none } } as unknown as Partial<MessageViewProps>)
const poll = (more: object): ChatMessage => message({ kind: 'poll', text: '', poll: { question: '어디로 갈까요?', options: ['강가', '숲길', '책방'], anonymous: false, multipleAnswers: false, quiz: false, correctOption: null, canRevote: true, shuffleOptions: false, voteCounts: [2, 1, 0], totalVoters: 3, mine: [0], closed: false, ...more } })

test('a day of this year has no weekday; another year\'s has its year', () => {
  const now = new Date(2026, 11, 28).getTime()
  assert.equal(serviceDate(new Date(2026, 11, 27, 9).getTime(), now), '12월 27일')
  assert.match(serviceDate(new Date(2025, 11, 27, 9).getTime(), now), /2025/)
})

test('one\'s own reaction stands first, the others in their order', () => {
  const html = draw(message({ reactions: [{ emoji: '❤️', count: 1, selected: false }, { emoji: '👍', count: 1, selected: false }, { emoji: '😂', count: 1, selected: true }] }))
  assert.deepEqual([...html.matchAll(/<span>(❤️|👍|😂)<\/span>/g)].map(found => found[1]), ['😂', '❤️', '👍'])
})

test('a forward says so on one line and whose on the next, with a face for a person or a channel and none for an account that is gone; on its way it takes the same two lines', () => {
  const of = (forward: object): string => draw(message({ forward: { fromName: '', date: null, hidden: false, ...forward } })), face = /bubble-forward-from"><[^>]*avatar/
  const person = of({ fromUid: 'p2', fromName: '다온' })
  assert.match(person, /bubble-forward-kind">전달됨</); assert.match(person, face); assert.match(person, /class="ellipsis">다온</)
  assert.match(of({ fromChannelId: 'ch', fromName: '소식' }), face)
  assert.doesNotMatch(of({ hidden: true }), face)
  assert.match(drawLocal(local({ forwarded: true })), /bubble-forward-kind">전달됨<\/span><span class="bubble-forward-from"><\/span>/)
})

test('a message that failed has one mark, the button beside it; its colour is the others\'', () => {
  const failed = drawLocal(local({ state: 'failed', busy: false, reason: '네트워크' }))
  assert.equal(failed.match(/lucide-circle-alert/g)?.length, 1); assert.match(failed, /class="history-failed" aria-label="보내지 못한 메시지 메뉴"/)
  const css = readFileSync('src/renderer/src/styles/history.css', 'utf8')
  assert.doesNotMatch(css, /\.history-message\.failed \.bubble/); assert.match(css, /\.history-failed \{ order: 1;/)
})

test('a file\'s time stands on the size\'s line and has its room there — more when edited; with a caption, a picture or reactions it is where it was', () => {
  const file = (more: object = {}): ChatMessage => message({ kind: 'file', text: '지도.pdf', mediaMetadata: {}, attachments: [{ index: 0, kind: 'file', name: '지도.pdf', size: 2048, available: true, blind: false }], ...more })
  assert.match(draw(file()), /class="file-message with-time"/); assert.match(draw(file()), /<small>2\.0 KB<span class="bubble-meta-space"><\/span><\/small>/)
  assert.match(draw(file({ edited: true }), { own: true }), /<small>[^<]*<span class="bubble-meta-space edited own">/)
  assert.doesNotMatch(draw(file({ caption: '보세요' })), /with-time/)
  assert.doesNotMatch(draw(file({ reactions: [{ emoji: '👍', count: 1, selected: false }] })), /with-time/)
  const two = draw(file({ attachments: [0, 1].map(index => ({ index, kind: 'file', name: `${index}.pdf`, size: 2048, available: true, blind: false })) }))
  assert.equal(two.match(/with-time/g)?.length, 1); assert.ok(two.indexOf('with-time') > two.indexOf('0.pdf'), 'the last one')
})

test('a poll fills the most voted answer to the end, writes each share of the voters, and marks one\'s own and a quiz\'s right and wrong', () => {
  assert.deepEqual(pollShares([2, 1, 0]), [1, .5, 0]); assert.deepEqual(pollShares([0, 0]), [0, 0]); assert.deepEqual(pollShares([Number.NaN, -1, 4]), [0, 0, 1])
  const html = draw(poll({}))
  assert.deepEqual([...html.matchAll(/bar-fill" style="width:([\d.]+)%/g)].map(found => found[1]), ['100', '50', '0'])
  assert.deepEqual([...html.matchAll(/option-percent">(\d+)%/g)].map(found => found[1]), ['67', '33', '0'])
  assert.deepEqual([...html.matchAll(/option-votes">(\d+)</g)].map(found => found[1]), ['2', '1'])
  assert.ok(html.indexOf('어디로 갈까요?') < html.indexOf('공개 투표'))
  const quiz = { quiz: true, correctOption: 1, mine: [0] }
  assert.deepEqual([0, 1, 2].map(index => pollMark(quiz, index)), ['wrong', 'correct', null])
  assert.deepEqual([0, 1].map(index => pollMark({ quiz: false, correctOption: null, mine: [1] }, index)), [null, 'chosen'])
})

test('before an answer a poll shows its places to press and nothing of the count beside them; square where several may be chosen', () => {
  const one = draw(poll({ mine: null })), several = draw(poll({ mine: null, multipleAnswers: true }))
  assert.equal(one.match(/class="poll-card-choice"/g)?.length, 3); assert.doesNotMatch(one, /option-percent|option-votes|poll-card-mark|bar-fill/)
  assert.equal(several.match(/class="poll-card-choice several"/g)?.length, 3)
})
