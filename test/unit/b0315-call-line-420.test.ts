import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MessageView, type MessageLayout } from '../../src/renderer/src/history/message'
import { replyOriginal } from '../../src/main/accounts/reply-context'
import { pinnedPreview } from '../../src/main/accounts/pinned-messages'
import { AccountNotifications, messageWords, type NotificationContent } from '../../src/main/messaging/notifications'
import { canApplyAction } from '../../src/main/messaging/message-actions'
import { incomingMessage } from '../../src/main/network/contracts'
import type { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { decodeDialog, decodeMessage, documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import { callLineText } from '../../src/shared/call-line'
import { messageListPreview } from '../../src/shared/chat-list-preview'
import { canForwardMessage } from '../../src/shared/forward'
import { setLanguage } from '../../src/shared/i18n'
import en from '../../src/shared/i18n/en.json'
import { messageCopyText, selectedMessagesText } from '../../src/shared/message-copy'
import { defaultPreferences, type ChatMessage } from '../../src/shared/model'
import { canReply } from '../../src/shared/reply-draft'
import { unreadCandidate, unreadEntry } from '../../src/shared/unread-entry'

// #420 piece 1 (contracts/420-app-tables.md §1): the line a call leaves in a 1:1 chat, written by the server in the caller's name — type 'call',
// callOutcome · callSeconds · callKind, text ''. Desktop draws it, words the list by it and leaves the ones that are no news out of what is unread.
const s = (stringValue: string) => ({ stringValue }), n = (value: number) => ({ integerValue: String(value) })
const map = (fields: Record<string, unknown>) => ({ mapValue: { fields } })
const me = 'me', ann = 'ann'
const room = { summary: { id: 'd1', version: '1:0', kind: 'direct', title: '안나', participantUids: [me, ann], preview: '', unreadCount: 0, markedUnread: false,
  readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null },
cutoff: null, participantNames: { me: '나', ann: '안나' }, accountUid: me } as unknown as ReadDialog
const stamp = (second: number) => ({ timestampValue: { seconds: String(1_750_000_000 + second), nanos: 0 } })
const doc = (id: string, second: number, fields: Record<string, unknown>): FirestoreDocument => ({
  name: `${documents}/chats/d1/messages/${id}`, updateTime: { seconds: '1', nanos: 0 }, fields: { createdAt: stamp(second), status: s('sent'), chatId: s('d1'), ...fields } } as unknown as FirestoreDocument)
const callDoc = (outcome: string, from = ann, seconds = 0, extra: Record<string, unknown> = {}, second = 10): FirestoreDocument =>
  doc('call_c1', second, { senderId: s(from), type: s('call'), text: s(''), callId: s('c1'), callKind: s('voice'), callOutcome: s(outcome), callSeconds: n(seconds), isEncrypted: { booleanValue: false }, ...extra })
const decoded = (document: FirestoreDocument): ChatMessage => { const message = decodeMessage(document, room); assert.ok(message); return message }
const call = (...args: Parameters<typeof callDoc>): ChatMessage => decoded(callDoc(...args))
const text = (id: string, second: number, from = ann): ChatMessage => decoded(doc(id, second, { senderId: s(from), type: s('text'), text: s('안녕') }))
const row = (fields: Record<string, unknown>) => {
  const dialog = decodeDialog({ name: `${documents}/chats/d1`, updateTime: { seconds: '1', nanos: 0 }, fields: { type: s('direct'), participantUids: { arrayValue: { values: [s(me), s(ann)] } },
    lastMessageId: s('call_c1'), lastMessageAt: stamp(10), ...fields } } as unknown as FirestoreDocument, me)
  assert.ok(dialog); return dialog.summary
}
const callRow = (event: Record<string, unknown> | null, from = ann) => row({ lastMessage: s(''), lastMessageType: s('call'), lastSenderId: s(from), ...(event ? { lastSystemEvent: map({ call: map(event) }) } : {}) })

// The table: what the one who called reads, what the one called reads, whether it is a missed call to them.
const table: [outcome: string, seconds: number, caller: string, called: string, missed: boolean][] = [
  ['answered', 192, '음성 통화 · 3:12', '음성 통화 · 3:12', false], ['missed', 0, '받지 않음', '부재중 전화', true], ['cancelled', 0, '취소한 통화', '부재중 전화', true],
  ['busy', 0, '상대가 통화 중', '부재중 전화', true], ['declined', 0, '받지 않음', '거절한 통화', false], ['failed', 0, '연결하지 못함', '연결하지 못함', false]]

test('C-1 the six lines on both sides: the same words in the room, the list, a quote, the pinned bar and a notice', () => {
  for (const [outcome, seconds, caller, called] of table) for (const [from, words] of [[me, caller], [ann, called]] as const) {
    const message = call(outcome, from, seconds)
    assert.equal(message.kind, 'call', outcome); assert.equal(message.system, false)
    assert.equal(callLineText(message.call), words, `${outcome} ${from}`)
    assert.equal(messageListPreview(message), words)
    assert.equal(replyOriginal(callDoc(outcome, from, seconds), room)?.text, words)
    assert.equal(pinnedPreview(message), words)
    assert.equal(messageWords(message), words)
    assert.equal(callRow({ outcome: s(outcome), seconds: n(seconds) }, from).preview, words, `row ${outcome} ${from}`)
  }
})

test('C-2 the time: minutes and seconds, hours from the first one, none for 0; read aloud in words', () => {
  const words = (seconds: number, spoken = false): string => callLineText(call('answered', ann, seconds).call, spoken)
  assert.equal(words(5), '음성 통화 · 0:05'); assert.equal(words(3599), '음성 통화 · 59:59')
  assert.equal(words(3600), '음성 통화 · 1:00:00'); assert.equal(words(3792), '음성 통화 · 1:03:12'); assert.equal(words(0), '음성 통화')
  assert.equal(words(192, true), '음성 통화, 3분 12초'); assert.equal(words(5, true), '음성 통화, 5초'); assert.equal(words(180, true), '음성 통화, 3분')
  assert.equal(words(3792, true), '음성 통화, 1시간 3분 12초'); assert.equal(words(3600, true), '음성 통화, 1시간'); assert.equal(words(0, true), '음성 통화')
  assert.equal(callLineText(call('missed').call, true), '부재중 전화')
})

test('C-3 what this version does not know reads «통화»: no crash, no «지원하지 않는 메시지»', () => {
  for (const extra of [{ callOutcome: s('transferred') }, { callKind: s('video') }, { callOutcome: n(3) }, { callOutcome: s('x'.repeat(5000)) }, { callKind: n(1) }]) {
    const message = call('answered', ann, 192, extra)
    assert.equal(message.kind, 'call'); assert.equal(messageListPreview(message), '통화', JSON.stringify(extra).slice(0, 60))
    assert.match(draw(message, false), /통화/); assert.doesNotMatch(draw(message, false), /지원하지 않/)
  }
  const bare = decoded(doc('call_c2', 11, { senderId: s(ann), type: s('call'), text: s('') }))
  assert.equal(messageListPreview(bare), '통화', 'no call fields at all')
  for (const seconds of [s('192'), n(-5), { doubleValue: 1.5 }, { doubleValue: 'NaN' }, { integerValue: 'many' }, map({})])
    assert.equal(messageListPreview(call('answered', ann, 0, { callSeconds: seconds })), '음성 통화', `a time that is none is not written: ${JSON.stringify(seconds)}`)
  assert.equal(callRow({ outcome: s('transferred'), seconds: n(0) }).preview, '통화')
  assert.equal(callRow({ outcome: s('answered'), seconds: s('x') }).preview, '음성 통화')
  assert.equal(callRow({}).preview, '통화'); assert.equal(callRow(null).preview, '통화')
  assert.equal(callLineText(undefined), '통화')
})

test('C-4 the list: whose call it was by lastSenderId, and the next message takes the row over', () => {
  assert.equal(callRow({ outcome: s('missed'), seconds: n(0) }, me).preview, '받지 않음')
  assert.equal(callRow({ outcome: s('missed'), seconds: n(0) }, me).topFromMe, true)
  assert.equal(callRow({ outcome: s('missed'), seconds: n(0) }, ann).preview, '부재중 전화')
  // The server drops lastSystemEvent with the next line; one left behind says nothing either.
  assert.equal(row({ lastMessage: s('안녕'), lastMessageType: s('text'), lastSenderId: s(ann), lastSystemEvent: map({ call: map({ outcome: s('missed'), seconds: n(0) }) }) }).preview, '안녕')
  assert.equal(row({ lastMessage: s('__deleted__:x'), lastMessageType: s('call'), lastSenderId: s(ann) }).preview, '', 'a deleted line stays empty')
})

test('C-5 unread: a missed call counts for the one called; an answered, a declined and a failed one do not (talky morse-read-marker.js isUnreadForReader)', () => {
  for (const [outcome, seconds, , , missed] of table) {
    assert.equal(unreadCandidate(call(outcome, ann, seconds), null, me), missed, outcome)
    assert.equal(unreadCandidate(call(outcome, me, seconds), null, me), false, `my own ${outcome}`)
    assert.equal(call(outcome, ann, seconds).readEligible, true, 'every line can still be read past, answered and reacted to')
  }
  // By its outcome alone, as the server counts: a kind this version does not know is still a call that was missed.
  assert.equal(unreadCandidate(call('missed', ann, 0, { callKind: s('video') }), null, me), true)
  assert.equal(unreadCandidate(call('transferred'), null, me), false)
  const read = { at: (1_750_000_000 + 1) * 1000, id: 'm1' }
  assert.deepEqual(unreadEntry({ messages: [text('m1', 1), call('declined', ann, 0, {}, 2), text('m3', 3)], hasMore: true }, 1, read, me), { kind: 'message', id: 'm3' })
  assert.deepEqual(unreadEntry({ messages: [text('m1', 1), call('missed', ann, 0, {}, 2), text('m3', 3)], hasMore: true }, 2, read, me), { kind: 'message', id: 'call_c1' })
  assert.deepEqual(unreadEntry({ messages: [text('m1', 1), call('declined', ann, 0, {}, 2)], hasMore: true }, 0, read, me), { kind: 'bottom' })
  assert.deepEqual(unreadEntry({ messages: [text('m1', 1), call('answered', ann, 60, {}, 2), text('m3', 3)], hasMore: true }, 2, null, me), { kind: 'message', id: 'm1' }, 'counted back over the counted ones')
})

test('C-6 a reply, a reaction and a deletion are allowed; an edit, a forward and a copy are not', () => {
  for (const from of [me, ann]) {
    const message = call('missed', from)
    assert.equal(canReply(message), true)
    assert.equal(canApplyAction({ kind: 'reaction' }, message, room), true); assert.equal(canApplyAction({ kind: 'delete' }, message, room), true)
    assert.equal(canApplyAction({ kind: 'edit' }, message, room), false)
    assert.equal(canForwardMessage(message), false)
    assert.equal(messageCopyText(message), '')
    assert.equal(selectedMessagesText([text('m1', 1), message], () => '안나'), '안녕', 'left out of several copied at once')
  }
})

test('C-7 the socket\'s message of a call is a message: it is not refused as one of an unknown kind', () => {
  assert.equal(incomingMessage({ id: 'call_c1', chatId: 'd1', senderId: ann, type: 'call', text: '', createdAt: 1_750_000_010_000 }).kind, 'call')
})

async function notices(outcome: string): Promise<NotificationContent[]> {
  const shown: NotificationContent[] = [], reader = { query: async () => [callDoc(outcome)], watch: () => () => {} } as unknown as FirestoreReader
  const notifications = new AccountNotifications(me, new AbortController().signal, () => ({ ready: true, reader, dialogs: new Map([['d1', room]]) }), {
    preferences: () => ({ ...defaultPreferences, showNotificationName: true, showNotificationPreview: true }), locked: () => false, appActive: () => false, foreground: () => false,
    show: (content: NotificationContent) => { shown.push(content); return () => {} }, open: () => {}, report: () => {} } as never, async () => true)
  notifications.receive({ chatId: 'd1', id: 'call_c1' } as never)
  await new Promise(resolve => setTimeout(resolve, 600))
  await notifications.close()
  return shown
}
test('C-8 a notice: «부재중 전화» for a missed call, none for one answered, declined or failed', async () => {
  const shown = await Promise.all(table.map(([outcome]) => notices(outcome)))
  assert.deepEqual(shown.map(list => list.map(content => content.body)), table.map(([, , , , missed]) => missed ? ['부재중 전화'] : []))
})

const layout: MessageLayout = { date: false, unread: false, top: false, bottom: false, name: false, photo: false, gutter: false, roomOnly: false }
const none = (): void => {}
function draw(message: ChatMessage, own: boolean): string {
  return renderToStaticMarkup(createElement(MessageView, { accountUid: me, chatId: 'd1', message, own, layout, read: 'read', selecting: false, selected: false, highlighted: false, pinned: false,
    autoTranslate: false, onMenu: none, onReply: none, onJumpReply: none, onOpenMedia: none, onToggle: none, onReaction: none }))
}
test('C-9 an ordinary bubble: a round telephone, the words, the time and the read mark; red only for a call the reader missed', () => {
  for (const [outcome, seconds, caller, called, missed] of table) {
    const mine = draw(call(outcome, me, seconds), true), theirs = draw(call(outcome, ann, seconds), false)
    for (const [html, words] of [[mine, caller], [theirs, called]] as const) {
      assert.match(html, /class="bubble"/, outcome); assert.match(html, /class="call-line/); assert.match(html, /class="call-line-icon"/)
      assert.ok(html.includes(`>${words}<`), `${outcome}: ${words}`); assert.match(html, /<time /)
      assert.doesNotMatch(html, /<button/, 'nothing to press yet'); assert.doesNotMatch(html, /selectable/, 'its words are not copied')
      assert.doesNotMatch(html, /<em/, 'no plain label under it')
    }
    assert.match(mine, /history-message own/); assert.match(mine, /read-mark/); assert.doesNotMatch(mine, /call-line missed/)
    assert.equal(/call-line missed/.test(theirs), missed, outcome)
  }
  const mine = draw(call('answered', me, 192), true), theirs = draw(call('answered', ann, 192), false)
  assert.match(mine, /lucide-phone-outgoing/); assert.match(theirs, /lucide-phone-incoming/)
  for (const html of [mine, theirs]) assert.match(html, /<strong aria-hidden="true">음성 통화 · 3:12<\/strong><span class="sr-only">음성 통화, 3분 12초<\/span>/)
  assert.doesNotMatch(draw(call('missed'), false), /phone-(in|out)|sr-only/)
  assert.doesNotMatch(draw(call('missed', ann, 0, { callKind: s('video') }), false), /call-line missed/, '«통화» is not red')
  const css = readFileSync('src/renderer/src/styles/history.css', 'utf8')
  assert.match(css, /\.call-line\.missed strong \{ color: var\(--danger\) \}/); assert.match(css, /\.call-line\.missed \.call-line-icon \{ background: var\(--danger-soft\); color: var\(--danger\) \}/)
})

test('C-10 the words are in English', () => {
  setLanguage('en')
  try {
    const english = (outcome: string, from: string, seconds = 0, spoken = false): string => callLineText(call(outcome, from, seconds).call, spoken)
    assert.deepEqual(['answered', 'missed', 'cancelled', 'busy', 'declined', 'failed'].map(outcome => [english(outcome, me, outcome === 'answered' ? 192 : 0), english(outcome, ann, outcome === 'answered' ? 192 : 0)]), [
      ['Voice call · 3:12', 'Voice call · 3:12'], ['No answer', 'Missed call'], ['Cancelled call', 'Missed call'], ['Line busy', 'Missed call'], ['No answer', 'Declined call'], ["Couldn't connect", "Couldn't connect"]])
    assert.equal(english('transferred', ann), 'Call')
    assert.equal(english('answered', ann, 3792, true), 'Voice call, 1 hour 3 minutes 12 seconds'); assert.equal(english('answered', ann, 61, true), 'Voice call, 1 minute 1 second')
  } finally { setLanguage('ko') }
  // «받지 않음» is also a choice of the download settings: the call's is its own word.
  assert.equal((en as Record<string, unknown>)['받지 않음'], "Don't download"); assert.equal((en as Record<string, unknown>)['받지 않음\u0004call'], 'No answer')
})

test('C-11 the words marketing gave for Russian and Japanese: each line on both sides, and the seconds read aloud', () => {
  const words: Record<'ru' | 'ja', [outcome: string, seconds: number, caller: string, called: string][]> = {
    ru: [['answered', 192, 'Голосовой звонок · 3:12', 'Голосовой звонок · 3:12'], ['missed', 0, 'Нет ответа', 'Пропущенный звонок'], ['cancelled', 0, 'Отменённый звонок', 'Пропущенный звонок'],
      ['busy', 0, 'Занято', 'Пропущенный звонок'], ['declined', 0, 'Нет ответа', 'Отклонённый звонок'], ['failed', 0, 'Не удалось соединиться', 'Не удалось соединиться'], ['later', 0, 'Звонок', 'Звонок']],
    ja: [['answered', 192, '音声通話・3:12', '音声通話・3:12'], ['missed', 0, '応答なし', '不在着信'], ['cancelled', 0, 'キャンセルした発信', '不在着信'],
      ['busy', 0, '話し中', '不在着信'], ['declined', 0, '応答なし', '拒否した着信'], ['failed', 0, '接続できませんでした', '接続できませんでした'], ['later', 0, '通話', '通話']] }
  try {
    for (const lang of ['ru', 'ja'] as const) { setLanguage(lang); for (const [outcome, seconds, caller, called] of words[lang]) {
      assert.equal(callLineText(call(outcome, me, seconds).call), caller, `${lang} ${outcome} me`); assert.equal(callLineText(call(outcome, ann, seconds).call), called, `${lang} ${outcome} ann`) } }
    const spoken = (seconds: number): string => callLineText(call('answered', ann, seconds).call, true)
    setLanguage('ru'); assert.deepEqual([1, 3, 12, 21, 192].map(spoken), ['1 секунда', '3 секунды', '12 секунд', '21 секунда', '3 минуты 12 секунд'].map(time => `Голосовой звонок, ${time}`))
    setLanguage('ja'); assert.equal(spoken(12), '音声通話、12秒')
  } finally { setLanguage('ko') }
})
