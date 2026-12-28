import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { documents } from '../../src/main/network/firestore-values'
import { MessageView, type MessageLayout, type MessageViewProps } from '../../src/renderer/src/history/message'
import { localChatMessage } from '../../src/renderer/src/history/local-media'
import { messageUnread, unreadPillTakes, unreadPillWidth } from '../../src/renderer/src/history/unread-count'
import type { LocalOutgoing } from '../../src/shared/delivery'
import { positionAt, type ChatMessage } from '../../src/shared/model'
import { furthestReads, messageReaders, readByMaxMembers, readByShown, unreadCounted, unreadTally } from '../../src/shared/read-by'
import type { ReadCursor } from '../../src/shared/read-receipts'

// #933 (contracts/933-group-unread-count.md; the user's own idea of 12-25 03:36, its picture approved 03:39): one's own message in a group says how many have
// not read it — the members but oneself right after it is sent, one fewer as each reads, nothing once all have. Telegram has only the menu's «N Seen».
const at = (ms: number, id = ''): ReadCursor => ({ at: ms, id })
const others = (count: number): string[] => Array.from({ length: count }, (_, n) => `u${n}`)
const room = (patch: Record<string, unknown> = {}) => ({ id: 'g1', kind: 'group', participantUids: ['me', ...others(5)], ...patch })
const written = 1_790_000_000_000
const message = (patch: Partial<ChatMessage> = {}): ChatMessage => ({ id: 'm5', chatId: 'g1', senderId: 'me', kind: 'text', text: 'hello', attachments: [], position: positionAt(written, 'm5'), version: '1:1',
  serverConfirmed: true, encrypted: false, silent: false, state: 'sent', readEligible: true, edited: false, system: false, reactions: [], ...patch }) as ChatMessage
const count = (positions: Record<string, ReadCursor>, participants = ['me', ...others(5)], withdrawn: string[] = []): number =>
  messageUnread(unreadTally(positions, participants, 'me', withdrawn), message(), true)

test('5 right after it is sent, 2 once three have read it, none once all have', () => {
  const before = Object.fromEntries(others(5).map((uid, n) => [uid, at(written - 1000 - n, `m${n}`)]))
  assert.equal(count({ me: at(written, 'm5'), ...before }), 5)
  assert.equal(count({ ...before, u0: at(written, 'm5'), u1: at(written + 10, 'm6'), u2: at(written + 999, 'm9') }), 2)
  assert.equal(count(Object.fromEntries(others(5).map(uid => [uid, at(written + 5, 'm6')]))), 0)
  // One with no read position has not read it.
  assert.equal(count({ u0: at(written, 'm5') }), 4)
})

test('one who came later is not counted, one who left or withdrew neither', () => {
  // The server puts a new member's read position at the moment they came (morse-join-read-position.js).
  const read = Object.fromEntries(others(5).map(uid => [uid, at(written + 5, 'm6')]))
  assert.equal(count({ ...read, late: at(written + 90_000) }, ['me', ...others(5), 'late']), 0)
  const none = {}
  assert.equal(count(none, ['me', ...others(4)]), 4)
  assert.equal(count(none, ['me', ...others(5)], ['u1', 'u2']), 3)
})

test('the same rule as who has read it, whatever the positions are', () => {
  const people = others(40), positions: Record<string, ReadCursor> = {}
  // The same id with a time a little before the message's (the server's fromMillis round trip), an empty id at the message's own millisecond and after it, none.
  people.forEach((uid, n) => { if (n % 7) positions[uid] = n % 5 === 0 ? at(written + (n % 3) - 1) : n % 5 === 1 ? at(written - 1, 'm5') : at(written + (n % 9) - 4, `m${n % 10}`) })
  const tally = unreadTally(positions, ['me', ...people], 'me', ['u3', 'u4'])
  assert.equal(tally.others, 38)
  for (let ms = -6; ms <= 6; ms++) for (const id of ['m0', 'm3', 'm5', 'm9', 'zz']) {
    const target = at(written + ms, id)
    assert.equal(tally.unread(target), 38 - messageReaders(positions, ['me', ...people], 'me', ['u3', 'u4'], target).length, `${ms} ${id}`)
  }
})

test('the number of a message never goes up as positions arrive, an older one from the disk or late included', () => {
  const kept = furthestReads({}, { u0: at(written + 5, 'm6'), u1: at(written - 5, 'm4') })
  const next = furthestReads(kept, { u0: at(written - 50, 'm1'), u1: at(written + 1, 'm5b'), u2: at(1, 'a') })
  assert.deepEqual(next, { u0: at(written + 5, 'm6'), u1: at(written + 1, 'm5b'), u2: at(1, 'a') })
  assert.deepEqual(kept, { u0: at(written + 5, 'm6'), u1: at(written - 5, 'm4') }, 'what was kept is left as it was')
})

test('groups of up to 100, private or public; no 1:1, secret chat, notice room or channel discussion', () => {
  assert.equal(readByMaxMembers, 100)
  assert.equal(unreadCounted(room()), true); assert.equal(unreadCounted(room({ publicGroup: true })), true)
  assert.equal(unreadCounted(room({ participantUids: ['me', ...others(99)] })), true)
  assert.equal(unreadCounted(room({ participantUids: ['me', ...others(100)] })), false)
  assert.equal(unreadCounted(room({ kind: 'direct', participantUids: ['me', 'u0'] })), false); assert.equal(unreadCounted(room({ kind: 'secret', participantUids: ['me', 'u0'] })), false)
  assert.equal(unreadCounted(room({ discussion: true })), false); assert.equal(unreadCounted(room({ id: 'channel_discuss_c1' })), false)
  // #932: the menu's «N명 읽음» holds for the same rooms.
  assert.equal(readByShown({ kind: 'group', participants: 100 }, true, 1000, 2000), true); assert.equal(readByShown({ kind: 'group', participants: 101 }, true, 1000, 2000), false)
})

test('only one\'s own message the server has: not another\'s, not a system line, not one it has not confirmed', () => {
  const tally = unreadTally({}, ['me', ...others(5)], 'me', [])
  assert.equal(messageUnread(tally, message(), true), 5)
  assert.equal(messageUnread(tally, message({ senderId: 'u0' }), false), 0)
  assert.equal(messageUnread(tally, message({ system: true }), true), 0)
  assert.equal(messageUnread(tally, message({ serverConfirmed: false }), true), 0)
  assert.equal(messageUnread(null, message(), true), 0)
  // #906: one kept for this account alone looks as any sent message nobody has read yet.
  assert.equal(messageUnread(unreadTally(Object.fromEntries(others(5).map(uid => [uid, at(written + 5, 'm6')])), ['me', ...others(5)], 'me', []), message({ held: true }), true), 5)
  for (const kind of ['image', 'video', 'voice', 'file', 'sticker', 'poll'] as const) assert.equal(messageUnread(tally, message({ kind }), true), 5, kind)
})

const layout: MessageLayout = { date: false, unread: false, top: false, bottom: false, name: false, photo: false, gutter: false, roomOnly: false }
const none = (): void => {}
const props = (patch: Partial<MessageViewProps>): MessageViewProps => ({ accountUid: 'me', chatId: 'g1', message: message(), own: true, layout, read: 'sent', selecting: false, selected: false, highlighted: false, autoTranslate: false,
  onMenu: none, onReply: none, onJumpReply: none, onOpenMedia: none, onToggle: none, onReaction: none, ...patch })
const draw = (patch: Partial<MessageViewProps>): string => renderToStaticMarkup(createElement(MessageView, props(patch)))
const counted = (unread: number, patch: Partial<MessageViewProps> = {}): string => draw({ counted: true, unread, ...patch })
const pill = /<svg class="bubble-unread" width="(\d+)" height="15"[^>]*role="img" aria-label="([^"]*)">[\s\S]*?<\/svg>/
const dateLine = (html: string): string => html.slice(html.lastIndexOf('<span class="bubble-meta'), html.length)
const without = (html: string): string => html.replace(pill, '')

test('first in the date line, once, before a pin and «편집됨», and spoken in four languages', () => {
  const html = counted(12, { pinned: true, message: message({ edited: true }) })
  assert.match(html, /<span class="bubble-meta"><svg class="bubble-unread"[\s\S]*?<\/svg><svg[^>]*bubble-pin[\s\S]*<span>편집됨<\/span><time/)
  assert.equal(html.match(pill)![2], '안 읽은 사람 12명'); assert.match(html, /<title>안 읽은 사람 12명<\/title>/, 'and with the mouse over it: a bare number says nothing'); assert.equal(html.match(/<svg class="bubble-unread"/g)?.length, 1)
  assert.doesNotMatch(counted(0), /bubble-unread/); assert.doesNotMatch(draw({ unread: 5 }), /bubble-unread/, 'a room that does not count')
  const parts = [0, 1, 2].map(index => ({ index, kind: 'image', name: `${index}.jpg`, available: true, size: 10 }))
  const album = counted(3, { message: message({ kind: 'image', text: '', attachments: parts as never, mediaMetadata: { imageWidthsPx: [800, 800, 800], imageHeightsPx: [600, 600, 600] } as never }) })
  assert.equal(album.match(/<svg class="bubble-unread"/g)?.length, 1, 'an album: one number')
  const word = (language: string): unknown => JSON.parse(readFileSync(`src/shared/i18n/${language}.json`, 'utf8'))['안 읽은 사람 {0}명']
  assert.deepEqual(['en', 'ru', 'ja'].map(word), ['Not read by {0}', 'Не прочитали: {0}', '未読{0}人'])
})

test('a pill of the time\'s colour with the number cut out of it, as tall as the tick', () => {
  const html = counted(5)
  assert.match(html, /<mask id="(unread-[\w-]+)"><rect[^>]*fill="#fff"[^>]*><\/rect><text[^>]*fill="#000"[^>]*>5<\/text><\/mask><rect[^>]*fill="currentColor" mask="url\(#\1\)"/)
  assert.ok(unreadPillWidth(10) > unreadPillWidth(9)); assert.equal(unreadPillTakes(0), 0)
})

// The user, 12-25 03:52: «다 읽은 체크표시 달라지지 않게 신경써줘» (contract §8).
test('the ticks and the time are as they were: the same with 5, 2 and none, and as in a room that does not count', () => {
  const poll = { kind: 'poll', text: '', poll: { question: 'q', options: ['a', 'b'], anonymous: false, multipleAnswers: false, quiz: false, correctOption: null, canRevote: true, shuffleOptions: false, voteCounts: [1, 0], totalVoters: 1, mine: null, closed: false } } as never
  // Photos, files, voice and stickers were looked at in the drawing harness (?group), their pictures the same to the pixel: these need a window.
  for (const read of ['sent', 'read'] as const) for (const [name, patch] of Object.entries({ text: {}, emoji: { text: '😀' }, poll })) {
    const plain = dateLine(draw({ read, message: message(patch) }))
    for (const unread of [5, 2, 0]) assert.equal(without(dateLine(counted(unread, { read, message: message(patch) }))), plain, `${name} ${read} ${unread}`)
    assert.match(plain, read === 'read' ? /class="read-mark"/ : /aria-label="보냄"/)
  }
  // Another's message and a 1:1 are drawn as before, whatever is given.
  for (const own of [false, true]) assert.doesNotMatch(draw({ own, message: message({ senderId: own ? 'me' : 'u0' }), read: 'read' }), /bubble-sized|bubble-twin|bubble-unread/)
  assert.equal(draw({ own: false, counted: true, unread: 3, message: message({ senderId: 'u0' }) }), draw({ own: false, message: message({ senderId: 'u0' }) }))
})

const twin = (html: string): string => html.match(/<div class="bubble-twin"[\s\S]*?<\/div><\/div>/)?.[0] ?? ''
const twinRow = (html: string): string => html.slice(html.indexOf('<div class="bubble-twin"'))
const local = (state: LocalOutgoing['state'], unread: number): string => {
  const item: LocalOutgoing = { id: 'm5', chatId: 'g1', sequence: 1, text: 'hello', createdAt: written, state, reason: '', busy: false, retryable: false }
  return draw({ message: localChatMessage(item, 'me'), outgoing: { item, onMenu: none }, counted: true, unread })
}
test('the bubble\'s height is always the one with two digits; only its width follows the number', () => {
  // The hidden twin holds the height: the same words with the same room for two digits, whatever the number — on its way, read by all.
  const two = twin(counted(12))
  assert.match(two, /aria-hidden="true">hello<span class="bubble-meta-space own" style="margin-right:25px"><\/span>/)
  for (const html of [counted(9), counted(1), counted(0), local('queued', 5), local('failed', 5), local('sent', 5)]) assert.equal(twin(html), two)
  // What is seen keeps the room the number takes now: none for none, as it is drawn today.
  const seen = (html: string): string => html.match(/<div class="bubble-text selectable bubble-sized"><div>([\s\S]*?)<\/div>/)![1]!
  assert.equal(seen(counted(0)), 'hello<span class="bubble-meta-space own"></span>'); assert.match(seen(counted(7)), /margin-right:19px/); assert.match(seen(counted(12)), /margin-right:25px/)
  assert.ok(draw({}).includes(`<div class="bubble-text selectable">${seen(counted(0))}</div>`))
  // A link is one in what is seen and plain words in the twin, so no key stops there and nothing is copied twice.
  const linked = counted(3, { message: message({ text: 'see a@b.com now' }) })
  assert.equal(linked.match(/class="bubble-link"/g)?.length, 1); assert.match(twin(linked), />see a@b.com now</)
  // Under reactions: the row and its twin, with the time as wide as with two digits.
  const reacted = (unread: number): string => counted(unread, { message: message({ reactions: [{ emoji: '👍', count: 5, selected: false }] as never }) })
  assert.match(twinRow(reacted(3)), /^<div class="bubble-twin" aria-hidden="true"><div class="bubble-reactions"><button[\s\S]*<span class="bubble-meta inline"><span class="bubble-unread" style="width:22px"><\/span><time/)
  assert.equal(twinRow(reacted(0)), twinRow(reacted(12)))
})

test('the twin is hidden, as wide as a bubble\'s inside may be here, and takes no width', () => {
  const css = readFileSync('src/renderer/src/styles/history.css', 'utf8')
  assert.match(css, /\.history-inner \{[^}]*container-type: inline-size/)
  assert.match(css, /\.bubble-twin \{[^}]*--inside: calc\(min\(var\(--msg-max\), 100cqw - var\(--row-pads\)\) - 2 \* var\(--msg-pad-x\)\);[^}]*width: var\(--inside\); margin-left: calc\(-1 \* var\(--inside\)\); visibility: hidden; pointer-events: none; user-select: none/)
  // The bubble's own bounds, which the twin's width is made of.
  assert.match(css, /\.bubble \{[^}]*max-width: min\(var\(--msg-max\), 100%\); padding: var\(--msg-pad-y\) var\(--msg-pad-x\)/)
  assert.match(css, /\.history-message\.own \{ justify-content: flex-end; padding-left: var\(--msg-margin-right\); padding-right: var\(--msg-margin-left\) \}/)
  assert.match(css, /\.history-message\.selecting \{ padding-left: 52px;/); assert.match(css, /\.history-message\.selecting \.bubble-twin \{ --row-pads: calc\(var\(--msg-margin-left\) \+ 52px\) \}/)
})

test('one on its way shows no number; sent, it does', () => {
  for (const state of ['queued', 'uploading', 'failed'] as const) assert.doesNotMatch(local(state, 5), /<svg class="bubble-unread"/, state)
  assert.equal(local('sent', 5).match(pill)?.[2], '안 읽은 사람 5명')
})

test('a move of one read position changes only the rows between where it was and where it is', () => {
  const people = others(99), positions = Object.fromEntries(people.map((uid, n) => [uid, at(written + n * 10, 'x')]))
  const rows = Array.from({ length: 200 }, (_, n) => message({ id: `r${n}`, position: positionAt(written + n * 5, `r${n}`) }))
  const numbers = (reads: Record<string, ReadCursor>): number[] => { const tally = unreadTally(reads, ['me', ...people], 'me', []); return rows.map(row => messageUnread(tally, row, true)) }
  const before = numbers(positions), after = numbers({ ...positions, u10: at(written + 150, 'x') })
  const changed = rows.flatMap((_, n) => before[n] !== after[n] ? [n] : [])
  assert.deepEqual([changed[0], changed.at(-1), changed.length], [21, 30, 10]); for (const n of changed) assert.equal(after[n], before[n]! - 1)
  // What a row is given for it is a number, compared by memo as it is; the lists of the members do not reach it.
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /counted=\{counted && entry\.own\} unread=\{messageUnread\(tally, entry\.message, entry\.own\)\}/); assert.match(widget, /counted=\{counted\} unread=\{tally\?\.others \?\? 0\}/)
  // Contract §7-4: a room of which no position is known says nothing until its document is heard.
  assert.match(widget, /const roomsHeard = useDesktop\(snapshot => snapshot\?\.link === 'ready'\)/); assert.match(widget, /kept\.known \|\|= roomsHeard \|\| Object\.keys\(kept\.furthest\)\.length > 0\n\s*return kept\.known \? unreadTally\(/)
  assert.match(readFileSync('src/renderer/src/history/message.tsx', 'utf8'), /export const MessageView = memo\(function MessageView\(props: MessageViewProps\)/)
})

test('100 read positions one after another over a page of rows: counted from one sorted list, well inside a frame each', () => {
  const people = others(99), rows = Array.from({ length: 80 }, (_, n) => message({ id: `r${n}`, position: positionAt(written + n * 5, `r${n}`) }))
  let kept: Record<string, ReadCursor> = {}, sum = 0
  const started = performance.now()
  for (let move = 0; move < 100; move++) {
    kept = furthestReads(kept, { ...kept, [people[move % 99]!]: at(written + move * 4, 'x') })
    const tally = unreadTally(kept, ['me', ...people], 'me', [])
    for (const row of rows) sum += messageUnread(tally, row, true)
  }
  assert.ok(sum > 0)
  assert.ok(performance.now() - started < 1600, 'under 16 ms each on a loaded machine')
})

test('the read times of 100 members come whole; more rows than were asked for are still refused', async () => {
  class FakeStream extends EventEmitter { cancel(): void {} }
  const streams: FakeStream[] = [], reader = new FirestoreReader({ signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }) })
  ;(reader as unknown as { client: unknown }).client = { runQuery: () => { const stream = new FakeStream(); streams.push(stream); return stream }, close: () => {}, getChannel: () => ({ getConnectivityState: () => 2 }) }
  const tick = () => new Promise(resolve => setImmediate(resolve))
  const answer = async (limit: number | undefined, rows: number): Promise<number | string> => {
    const asked = reader.query(`${documents}/chats/g1`, { from: [{ collectionId: 'readTimes' }], ...(limit ? { limit: { value: limit } } : {}) }, new AbortController().signal).then(found => found.length, error => (error as { code?: string }).code ?? 'refused')
    await tick(); await tick()
    const stream = streams.at(-1)!
    for (let n = 0; n < rows; n++) stream.emit('data', { document: { name: `${documents}/chats/g1/readTimes/u${n}`, fields: {}, updateTime: { seconds: '1', nanos: 0 } } })
    stream.emit('end')
    return asked
  }
  assert.equal(await answer(100, 100), 100); assert.equal(await answer(100, 101), 'data')
  assert.equal(await answer(undefined, 81), 81); assert.equal(await answer(undefined, 82), 'data'); assert.equal(await answer(41, 81), 81)
})
