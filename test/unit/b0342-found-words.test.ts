import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MessageView, type MessageLayout, type MessageViewProps } from '../../src/renderer/src/history/message'
import { ChatSearchPanel } from '../../src/renderer/src/history/chat-search'
import { showFound } from '../../src/renderer/src/history/found-words'
import { positionAt, type ChatMessage } from '../../src/shared/model'
import { foundRun } from '../../src/shared/search-highlight'
import { mounted, settle } from './mounted'

// #342: a room's search marks what was searched in the bubbles it found, by the rule of both phones (MorseRoomSearchMark.range · RoomSearchHighlight.kt):
// any case, where the query starts a word, else where it first is, on to that word's end; one a bubble, none where the words shown do not have it.
const run = (text: string, query: string): string | null => { const found = foundRun(text, query); return found && text.slice(found.start, found.end) }

test('the word it starts is marked to its end, in any case', () => {
  assert.deepEqual(foundRun('Hello world', 'wor'), { start: 6, end: 11 })
  assert.deepEqual(foundRun('hello, World!', 'world'), { start: 7, end: 12 })
  assert.equal(run('내일 회의는 세 시', '회의'), '회의는')
})
// A room's search finds letters anywhere, so a word that only begins alike («회사») is not what was found.
test('what was found inside a word is marked from there to that word\'s end, not another word that begins alike', () => {
  assert.equal(run('Hello world', 'orl'), 'orld'); assert.equal(run('이번회의는 네 시', '회의'), '회의는'); assert.equal(run('이번회의 뒤 회사로', '회의'), '회의')
  assert.equal(run('이번회의 뒤 회의실로', '회의'), '회의실로', 'a word it starts comes first')
})
test('with the query nowhere in the words shown (a file found by its name, a translation) nothing is marked', () => {
  assert.equal(foundRun('Hello world', 'xyz'), null); assert.equal(foundRun('hello world', 'hello there'), null); assert.equal(foundRun('세 시  회의실', '세 시 회의'), null)
})
test('the first of several places, and the spaces around the query count for nothing', () => {
  assert.deepEqual(foundRun('a mor and morse, morse', 'morse'), { start: 10, end: 15 }); assert.deepEqual(foundRun('Hello world', ' wor '), { start: 6, end: 11 }); assert.equal(foundRun('Hello', '  '), null)
})
test('nothing for nothing, and a letter that grows in small letters does not move the place', () => {
  assert.equal(foundRun('Hello', ''), null); assert.equal(foundRun('', 'a'), null)
  assert.equal(run('İİİ word', 'WORD'), 'word')
})

const message = (patch: Partial<ChatMessage> = {}): ChatMessage => ({ id: 'm5', chatId: 'g1', senderId: 'me', kind: 'text', text: 'Hello world, see https://example.com/world now', attachments: [], position: positionAt(1_790_000_000_000, 'm5'), version: '1:0',
  serverConfirmed: true, encrypted: false, silent: false, state: 'sent', readEligible: true, edited: false, system: false, reactions: [], ...patch }) as ChatMessage
const layout: MessageLayout = { date: false, unread: false, top: false, bottom: false, name: false, photo: false, gutter: false, roomOnly: false }
const none = (): void => {}
const draw = (patch: Partial<MessageViewProps> = {}): string => renderToStaticMarkup(createElement(MessageView, { accountUid: 'me', chatId: 'g1', message: message(), own: true, layout, read: 'sent', selecting: false, selected: false, highlighted: false,
  autoTranslate: false, onMenu: none, onReply: none, onJumpReply: none, onOpenMedia: none, onToggle: none, onReaction: none, ...patch } as MessageViewProps))
const marks = (html: string): string[] => [...html.matchAll(/<mark class="found-words">([^<]*)<\/mark>/g)].map(found => found[1]!)

test('the found bubbles of the searched room are marked while its search is open, no other', () => {
  assert.deepEqual(marks(draw()), [])
  const end = showFound('me', 'g1', 'wor', ['m5', 'm9'])
  assert.deepEqual(marks(draw()), ['world'])
  assert.deepEqual(marks(draw({ message: message({ id: 'm6' }) })), [], 'one it did not find')
  assert.deepEqual(marks(draw({ chatId: 'g2' })), [], 'another room')
  assert.deepEqual(marks(draw({ accountUid: 'you' })), [], 'another account')
  assert.deepEqual(marks(draw({ translationRoom: 'preview:g1' })), [], 'the preview of a forward')
  assert.deepEqual(marks(draw({ message: message({ kind: 'file', text: '', caption: 'a world', attachments: [{ index: 0, kind: 'file', name: 'a.pdf', size: 3 }] as unknown as ChatMessage['attachments'] }) })), ['world'], 'a caption')
  end()
  assert.deepEqual(marks(draw()), [], 'the search closed')
})
test('a run through an address keeps the address one link', () => {
  const end = showFound('me', 'g1', 'https', ['m5'])
  const html = draw(); assert.deepEqual(marks(html), ['https'])
  assert.match(html, /<a class="bubble-link" href="https:\/\/example\.com\/world"[^>]*><mark class="found-words">https<\/mark>:\/\/example\.com\/world<\/a>/)
  end()
  const over = showFound('me', 'g1', 'see https', ['m5'])
  assert.deepEqual(marks(draw()), ['see ', 'https']); over()
})
test('a later search is not taken down by the end of the one before it', () => {
  const one = showFound('me', 'g1', 'hello', ['m5']), two = showFound('me', 'g1', 'world', ['m5'])
  one(); assert.deepEqual(marks(draw()), ['world']); two(); assert.deepEqual(marks(draw()), [])
})
test('the search panel hands its results to the room, and takes them back when it closes', async () => {
  const hit = (id: string) => ({ id, position: positionAt(1_790_000_000_000, id), sender: 'a', senderId: 'me', kind: 'text', snippet: 'Hello world' })
  const asked: string[] = [], bridge = globalThis as unknown as { window: { morse: Record<string, unknown> } }, before = bridge.window.morse
  bridge.window.morse = { ...before, searchMessages: async (_uid: string, _chat: string, id: string, text: string) => { asked.push(text); return { id, query: text, revision: 1, status: 'ready', hits: [hit('m5')], scanned: 1, hasMore: false, limited: false, message: '' } },
    jumpSearch: async () => {}, closeSearch: async () => {} }
  try {
    const panel = mounted(createElement(() => { const outer = ChatSearchPanel({ accountUid: 'me', chatId: 'g1' }) as unknown as { type: (props: unknown) => unknown; props: unknown }; return outer.type(outer.props) as ReactElement }))
    const input = panel.all.find(each => each.type === 'input')!, change = input.props.onChange as (event: unknown) => void
    change({ target: { value: 'wor' } })
    const form = panel.all.find(each => each.type === 'form')!, submit = form.props.onSubmit as (event: unknown) => void
    submit({ preventDefault() {} }); await settle()
    assert.deepEqual(asked, ['wor']); assert.deepEqual(marks(draw()), ['world'])
    ;(panel.all.find(each => each.type === 'input')!.props.onChange as (event: unknown) => void)({ target: { value: '' } }); await settle()
    assert.deepEqual(marks(draw()), [], 'the field emptied')
    submit({ preventDefault() {} }); panel.end()
    assert.deepEqual(marks(draw()), [])
  } finally { bridge.window.morse = before }
})
test('an inquiry room is named as its translations are, and the mark takes no room of its own', () => {
  assert.match(readFileSync('src/renderer/src/history/chat-search.tsx', 'utf8'), /roomId=\{inquiryQueueChatId\(inquiryId\)\}/)
  const css = readFileSync('src/renderer/src/styles/history.css', 'utf8'), rule = /\n\.found-words \{([^}]*)\}/.exec(css)![1]!
  assert.match(rule, /color: inherit/); assert.doesNotMatch(rule, /padding|margin|font/)
})
