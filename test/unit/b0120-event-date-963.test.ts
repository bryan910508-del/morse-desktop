import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { eventMessageText } from '../../src/shared/chat-event'
import { eventDateSaid, eventFields, eventLine, eventOf, eventRowLine, eventWire, forwardedText, shownTranslation, shownWords } from '../../src/shared/event-date'
import { setLanguage, type Language } from '../../src/shared/i18n'
import type { ChatMessage, SendWire } from '../../src/shared/model'
import { chatListPreviewText, messageListPreview } from '../../src/shared/chat-list-preview'
import { messageCopyText } from '../../src/shared/message-copy'
import { translationText } from '../../src/shared/translation'
import { forwardPreviewBase } from '../../src/shared/forward-draft'
import { inquiryChatMessage } from '../../src/shared/channel-inquiries'
import { decodeInquiryMessage } from '../../src/main/accounts/channel-inquiries'
import { forwardQueueFields } from '../../src/main/accounts/scheduled-forward'
import { pinnedPreview } from '../../src/main/accounts/pinned-messages'
import { replyOriginal } from '../../src/main/accounts/reply-context'
import { messageWords } from '../../src/main/messaging/notifications'
import { OutboxPump } from '../../src/main/messaging/outbox'
import { textDigest } from '../../src/main/messaging/text-identity'
import { incomingMessage } from '../../src/main/network/contracts'
import { decodeMessage, documents, type ReadDialog } from '../../src/main/network/firestore-values'
import { executeForwardBatch } from '../../src/main/storage/forward-batch-table'
import { forwardJobPartsTable, forwardJobsTable } from '../../src/main/storage/forward-job-protocol'
import { executeForward } from '../../src/main/storage/forward-table'
import { executeForwardTexts } from '../../src/main/storage/forward-text-batch-table'
import { forwardTextWire } from '../../src/main/storage/forward-batch-table'

// #963 (contracts/963-event-date.md): «내일 15:00» sent from Seoul was read as 15:00 in London too — the date's letters are the
// sender's. The two fields beside the words now go with them, and whoever reads an event sees its date in their own zone.
const seoul3 = Date.UTC(2026, 11, 26, 6, 0) // 26 December 2026, 15:00 in Seoul
const sent = '📅 저녁\n12월 26일 오후 3:00'
function zone(t: TestContext, name: string, language: Language = 'ko'): void {
  const before = process.env.TZ
  process.env.TZ = name; setLanguage(language)
  t.after(() => { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; setLanguage('ko') })
}
const said = (at: number, timeZone: string, locale: string): string => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(at)
const message = (over: Partial<ChatMessage> = {}): ChatMessage => ({ id: 'm1', chatId: 'c1', senderId: 'you', kind: 'text', text: sent, event: { title: '저녁', at: seoul3 }, position: { seconds: 1_790_000_000, nanoseconds: 0, id: 'm1' },
  serverConfirmed: true, encrypted: false, readEligible: true, state: 'sent', edited: false, version: '1:0', system: false, reactions: [], ...over })

test('an event sent in Seoul says its time in London and in New York, before and after summer time', t => {
  zone(t, 'Europe/London', 'en')
  assert.equal(shownWords(message()), `📅 저녁\n${said(seoul3, 'Europe/London', 'en-US')}`); assert.match(shownWords(message()), /\n.*2026.*6:00/)
  process.env.TZ = 'America/New_York'
  assert.match(shownWords(message()), /\n.*26.*2026.*1:00/)
  // The clocks go forward in New York on 8 March 2026 and back on 1 November: the same 15:00 in Seoul is 1:00, then 2:00, then 1:00.
  const at = (month: number, day: number): string => shownWords(message({ event: { title: '저녁', at: Date.UTC(2026, month, day, 6, 0) } }))
  assert.match(at(2, 7), / 1:00/); assert.match(at(2, 9), / 2:00/); assert.match(at(9, 31), / 2:00/); assert.match(at(10, 2), / 1:00/)
})
test('a time that is another day here says that day', t => {
  zone(t, 'America/New_York', 'en')
  const early = Date.UTC(2026, 11, 31, 23, 0) // 1 January 2027, 8:00 in Seoul
  assert.match(shownWords(message({ event: { title: '저녁', at: early } })), /\nDec 31, 2026/)
  process.env.TZ = 'Asia/Seoul'; assert.match(shownWords(message({ event: { title: '저녁', at: early } })), /\nJan 1, 2027/)
})
test('the date is in this app’s language, with its year', t => {
  zone(t, 'Asia/Seoul')
  for (const [language, locale] of [['ko', 'ko-KR'], ['en', 'en-US'], ['ja', 'ja-JP'], ['ru', 'ru-RU']] as const) {
    setLanguage(language); assert.equal(eventDateSaid(seoul3), said(seoul3, 'Asia/Seoul', locale)); assert.match(shownWords(message()), /2026/)
  }
})
test('an old message, a corrected one and one whose words are not the event’s stay as they were written', () => {
  for (const over of [{ event: undefined }, { edited: true }, { edited: true, text: '📅 저녁\n12월 26일 오후 4:00' }, { text: '📅 저녁' }, { text: '📅 저녁\n' }, { text: '📅 점심\n12월 26일 오후 3:00' }, { text: `${sent}\n늦지 마` },
    { text: '저녁\n12월 26일 오후 3:00' }, { kind: 'image' as const }, { system: true }, { encrypted: true }]) {
    const own = message(over); assert.equal(eventOf(own), null, JSON.stringify(over)); assert.equal(shownWords(own), own.text); assert.equal(eventLine(own), null); assert.equal(shownTranslation('📅 Dinner\nDec 26 3:00 PM', own), '📅 Dinner\nDec 26 3:00 PM')
  }
  for (const [title, at] of [['', 1], ['  ', 1], ['a', Number.NaN], ['a', Infinity], ['a', -1], ['a', 253_402_300_800_000], ['a', '1'], [undefined, 1], ['a', undefined]] as const) assert.equal(eventFields(title, at), null)
})
test('a title that holds a line break is still the event’s', t => {
  zone(t, 'Europe/London', 'en')
  const own = message({ text: '📅 저녁\n모두\n12월 26일 오후 3:00', event: { title: '저녁\n모두', at: seoul3 } })
  assert.equal(shownWords(own), `📅 저녁\n모두\n${eventDateSaid(seoul3)}`); assert.equal(eventLine(own), '📅 저녁\n모두')
})
test('a translation of two lines ends in the date said here; any other is as it came', t => {
  zone(t, 'Europe/London', 'en')
  assert.equal(translationText(message()), sent, 'the translator is given the words as they were sent')
  assert.equal(shownTranslation('📅 Dinner\nDecember 26, 3:00 p.m.', message()), `📅 Dinner\n${eventDateSaid(seoul3)}`)
  assert.equal(shownTranslation('📅 Dinner, December 26, 3:00 p.m.', message()), '📅 Dinner, December 26, 3:00 p.m.')
  assert.equal(shownTranslation('📅 Dinner\nDecember 26\n3:00 p.m.', message()), '📅 Dinner\nDecember 26\n3:00 p.m.')
})

const text = (value: string) => ({ stringValue: value }), time = (at: number) => ({ timestampValue: { seconds: String(Math.floor(at / 1000)), nanos: at % 1000 * 1e6 } })
const doc = (fields: Record<string, unknown>, name = `${documents}/chats/c1/messages/m1`) => ({ name, createTime: { seconds: '1798000000', nanos: 0 }, updateTime: { seconds: '1798000001', nanos: 0 },
  fields: { id: text('m1'), chatId: text('c1'), senderId: text('you'), type: text('text'), text: text(sent), status: text('sent'), createdAt: time(Date.UTC(2026, 11, 25)), eventTitle: text('저녁'), eventDate: time(seoul3), ...fields } }) as never
const dialog = (kind = 'direct') => ({ accountUid: 'me', cutoff: null, participantNames: {}, summary: { id: 'c1', kind, participantUids: ['me', 'you'], title: 'you' } }) as unknown as ReadDialog
test('the two fields are read from the server’s document, from the socket and from a queued message', t => {
  zone(t, 'Europe/London', 'en')
  const read = decodeMessage(doc({}), dialog())!
  assert.deepEqual(read.event, { title: '저녁', at: seoul3 }); assert.equal(read.text, sent, 'the words stay as they were sent: the edit box and the translator take them')
  assert.deepEqual(decodeMessage(doc({ eventDate: { integerValue: String(seoul3) } }), dialog())!.event, { title: '저녁', at: seoul3 })
  assert.equal(decodeMessage(doc({ eventDate: undefined as never }), dialog())!.event, undefined)
  assert.equal(decodeMessage(doc({}), dialog('secret'))!.event, undefined); assert.equal(decodeMessage(doc({ isEncrypted: { booleanValue: true } }), dialog())!.event, undefined)
  const live = { id: 'm1', chatId: 'c1', senderId: 'you', type: 'text', text: sent, createdAt: 1_790_000_000_000, eventTitle: '저녁', eventDate: seoul3 }
  assert.deepEqual(incomingMessage(live).event, { title: '저녁', at: seoul3 }); assert.equal(incomingMessage({ ...live, isEncrypted: true }).event, undefined); assert.equal(incomingMessage({ ...live, eventDate: 'soon' }).event, undefined)
})
test('a quote, a pin, what is copied: as the bubble says it; the list and a notice: the title alone', t => {
  zone(t, 'Europe/London', 'en')
  const here = eventDateSaid(seoul3), flat = `📅 저녁 ${here.replace(/\s+/g, ' ')}`
  assert.equal(replyOriginal(doc({}), dialog())!.text, flat); assert.equal(replyOriginal(doc({ isEdited: { booleanValue: true } }), dialog())!.text, sent.replace('\n', ' '))
  assert.equal(pinnedPreview(message()), flat); assert.equal(messageCopyText(message()), `📅 저녁\n${here}`); assert.equal(messageCopyText(message({ edited: true })), sent)
  assert.equal(messageWords(message()), '📅 저녁'); assert.equal(messageListPreview(message()), '📅 저녁')
  assert.equal(messageListPreview(message({ event: undefined })), '📅 저녁', 'the row’s own line has no fields beside it: the title without the sender’s hour')
  assert.equal(chatListPreviewText(sent, 'text'), '📅 저녁'); assert.equal(chatListPreviewText('📅 Dinner\nDec 26 3:00 PM'), '📅 Dinner')
  for (const own of ['📅 저녁\n집에서', '📅 저녁', `${sent}\n늦지 마`, '저녁\n15:00']) assert.equal(eventRowLine(own), own)
})
test('one who forwards an event sends its two fields too; not of one corrected since', () => {
  assert.deepEqual(forwardedText(message()), { text: sent, event: { title: '저녁', at: seoul3 } })
  assert.deepEqual(forwardedText(message({ edited: true })), { text: sent }); assert.deepEqual(forwardedText(message({ text: '안녕', event: undefined })), { text: '안녕' })
  assert.equal(eventOf(forwardPreviewBase(message(), 'me', 'you', 1)) === null, false)
  assert.equal(eventOf(forwardPreviewBase(message({ edited: true }), 'me', 'you', 1)), null, 'the copy is not a corrected message: its date must not come back')
})

function db(): Database.Database {
  const value = new Database(':memory:')
  value.exec(`CREATE TABLE forward_receipts (operation_id TEXT PRIMARY KEY, request_digest TEXT NOT NULL, content_digest TEXT NOT NULL);
    CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT);
    CREATE TABLE upload_parts (intent_id TEXT NOT NULL, part_index INTEGER NOT NULL, descriptor TEXT NOT NULL, source BLOB NOT NULL, url TEXT, PRIMARY KEY(intent_id,part_index));`)
  value.exec(forwardJobsTable); value.exec(forwardJobPartsTable)
  return value
}
const wires = (value: Database.Database): Record<string, unknown>[] => (value.prepare('SELECT wire,digest FROM intents ORDER BY sequence').all() as { wire: string; digest: string }[]).map(row => {
  const wire = JSON.parse(row.wire) as Record<string, unknown>; assert.equal(textDigest(wire as unknown as SendWire), row.digest); return wire })
const event = { title: '저녁', at: seoul3 }, source = (messageId: string) => ({ chatId: 'src', messageId, version: '1:0' })
test('forwarded one, several, or among pictures: every copy kept on this device carries them, and a plain text none', () => {
  const one = db(), many = db(), mixed = db(), targets = [{ chatId: 'c1', messageId: 'A1' }, { chatId: 'c2', messageId: 'A2' }]
  executeForward(one, 'me', { kind: 'enqueue-forward', request: { id: 'o1', source: source('s1'), targets } as never, text: sent, isSilent: false, event })
  executeForwardTexts(many, 'me', { kind: 'enqueue-forward-texts', request: { id: 'o2', sources: [source('s1'), source('s2')], targets: [{ chatId: 'c1', messageIds: ['B1', 'B2'] }] } as never, content: [{ text: sent, isSilent: false, event }, { text: '안녕', isSilent: false }] })
  executeForwardBatch(mixed, 'me', { kind: 'enqueue-forward-batch', request: { id: 'o3', sources: [source('s1'), source('s2')], targets: [{ chatId: 'c1', messageIds: ['C1', 'C2'] }] } as never,
    content: [{ kind: 'text', text: sent, isSilent: false, event }, { kind: 'text', text: '안녕', isSilent: false }] })
  assert.deepEqual(wires(one).map(wire => [wire.eventTitle, wire.eventDate]), [['저녁', seoul3], ['저녁', seoul3]])
  for (const value of [many, mixed]) assert.deepEqual(wires(value).map(wire => [wire.eventTitle, wire.eventDate, 'event' in wire]), [['저녁', seoul3, false], [undefined, undefined, false]])
})
test('a forward scheduled for later puts them into the server’s queue', () => {
  const wire = forwardTextWire('me', { source: source('s1') } as never, { chatId: 'c1', messageId: 'Q1' }, sent, false, event)
  const fields = forwardQueueFields(wire as unknown as Record<string, unknown>, 'scheduled', 1_790_000_000_000, '')
  assert.deepEqual([fields.eventTitle, fields.eventDate], [{ stringValue: '저녁' }, { integerValue: String(seoul3) }])
})
test('the digest is the server’s: the title after its strings, the date after its numbers', () => {
  const wire = { id: 'm', chatId: 'c1', senderId: 'me', type: 'text', text: sent, isSilent: false, isEncrypted: false, protocolVersion: 3 as const, replyToId: 'r1', ...eventWire(sent, event) }
  // talky-server morse-message-authority.js:7-8 canonical(): strings in their order (… replyToId … eventTitle), then numbers (… eventDate).
  const canonical = JSON.stringify({ type: 'text', text: sent, isSilent: false, isEncrypted: false, replyToId: 'r1', eventTitle: '저녁', eventDate: seoul3 })
  assert.equal(textDigest(wire as SendWire), createHash('sha256').update(canonical).digest('hex'))
})

function outbox(t: TestContext, kind = 'direct') {
  const dialogs = new Map([['c1', { id: 'c1', kind, participantUids: ['me', 'you'], composeAccess: true, canSend: true }]]), kept: Record<string, unknown>[] = []
  const auth = { signal: new AbortController().signal, storageScope: 's:1', authorize: async () => ({}), sender: { ready: false } }
  const pump = new OutboxPump('me', '/nowhere', auth as never, new Promise<void>(() => {}), () => ({ ready: true, dialogs, reader: { query: async () => [] } }) as never, () => {}, () => {})
  const inner = pump as unknown as Record<string, unknown>
  inner.opening = Promise.resolve(); inner.initialized = true
  inner.repository = { async call(command: { kind: string; wire?: Record<string, unknown> }) { if (command.kind === 'enqueue') kept.push(command.wire!); return command.kind === 'text-known' ? false : [] }, close: async () => {} }
  t.after(() => pump.close(false))
  return { pump, kept }
}
test('an event written here is sent with them; a text that is not its event’s words, and any other text, without', async t => {
  const { pump, kept } = outbox(t), words = eventMessageText('저녁', seoul3)
  await pump.enqueue('c1', words, 'n1', null, () => {}, false, event); await pump.enqueue('c1', '안녕', 'n2', null, () => {}, false, event); await pump.enqueue('c1', words, 'n3')
  assert.deepEqual(kept.map(wire => [wire.text, wire.eventTitle, wire.eventDate]), [[words, '저녁', seoul3], ['안녕', undefined, undefined], [words, undefined, undefined]])
})
test('a secret chat’s message never carries them outside its seal', async t => {
  const { pump, kept } = outbox(t, 'secret'), words = eventMessageText('저녁', seoul3)
  await assert.rejects(pump.enqueue('c1', words, 'n1', null, () => {}, false, event), 'nothing is written into a secret chat here'); assert.equal(kept.length, 0)
  // And were it ever allowed: the words go, the title and the time beside them do not.
  Object.assign(pump, { eligible: () => true }); await pump.enqueue('c1', words, 'n2', null, () => {}, false, event)
  assert.deepEqual(kept.map(wire => [wire.text, wire.eventTitle, wire.eventDate]), [[words, undefined, undefined]])
})
test('while it goes, and among the messages to be sent later, it says the same date', t => {
  zone(t, 'Europe/London', 'en')
  const outboxSource = readFileSync('src/main/messaging/outbox.ts', 'utf8'), local = readFileSync('src/renderer/src/history/local-media.ts', 'utf8'), later = readFileSync('src/main/accounts/deferred-messages.ts', 'utf8')
  assert.equal(outboxSource.match(/\.\.\.eventOfWire\(row\.wire/g)?.length, 2); assert.match(local, /item\.event \? \{ event: item\.event \} : \{\}/); assert.match(later, /messageEvent\(/)
})

test('in an inquiry room: an event and a forwarded one say the date with its year, quoted and copied alike', t => {
  zone(t, 'Europe/London', 'en')
  const room = { id: 'q1', cutoff: null }, name = `${documents}/channelInquiries/q1/messages/m1`, here = `📅 저녁\n${eventDateSaid(seoul3)}`
  const own = decodeInquiryMessage(doc({ type: text('event'), text: text('') }, name), room, 'me')!, copy = decodeInquiryMessage(doc({}, name), room, 'me')!
  assert.equal(own.label, here); assert.equal(shownWords(inquiryChatMessage(copy, 'q1')), here); assert.equal(copy.text, sent)
  assert.deepEqual(forwardedText(inquiryChatMessage(own, 'q1')).event, event, 'and goes on to a chat with its date')
  assert.equal(shownWords(inquiryChatMessage({ ...copy, edited: true }, 'q1')), sent)
})
