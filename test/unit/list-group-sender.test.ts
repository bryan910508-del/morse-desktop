import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { decodeDialog, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { ChatListTops, expiredTop } from '../../src/main/accounts/chat-list-tops'
import { ExpiredRowLines, HiddenRowLines } from '../../src/main/accounts/hidden-row-lines'
import { AccountSession } from '../../src/main/accounts/session'
import type { DialogSummary, MessagePosition } from '../../src/shared/model'

// Backlog #60 (P2 gaps 11-27 #2, review 14:4x — Telegram's form): a group's row names who wrote its newest message —
// «나» for this account, else the person's name — before the line, as tdesktop's does (HistoryItem::toPreview: the
// sender of a message in any chat that is not a user's, history_item.cpp:5017-5023, «You» or the short name :4990-4994;
// drawn as «{from}: » dialogs/ui/dialogs_message_view.cpp:612). Not for a 1:1, a secret chat, a member · auto-delete ·
// deleted line, nor a channel post mirrored into its discussion (lastSenderType 'channel_post'). The server writes
// lastSenderId with every line and removes it with a line that has none (talky morse-message-authority.js:176; iOS repo
// firebase/functions/morse-last-sender.emu.js:2), so the room document's sender is its line's — as Android reads it
// (ChatListSender.kt:23 bd400f57). Review 22:3x: no server writes lastSenderLineAt (iOS a6c553e8 sets it on the device
// while reading, MorseChatListSendState.swift:24); the documents below are the server's shape, without it. The name is the app's
// own order: the name this account saved, then the profile's, then the room's copy (session applyNames).

const root = 'projects/talky-a38c3/databases/(default)/documents/chats'
const members = (...uids: string[]) => ({ arrayValue: { values: uids.map(uid => ({ stringValue: uid })) } })
const when = { timestampValue: { seconds: '1791700000', nanos: 0 } }
const chat = (fields: Record<string, unknown>, type = 'group'): FirestoreDocument => ({ name: `${root}/c1`, updateTime: { seconds: '1', nanos: 0 }, createTime: { seconds: '1', nanos: 0 },
  fields: { type: { stringValue: type }, participantUids: members('me', 'u2', 'u3'), lastMessage: { stringValue: '안녕' }, lastMessageType: { stringValue: 'text' }, lastMessageAt: when,
    lastSenderId: { stringValue: 'u2' }, ...fields } } as unknown as FirestoreDocument)
const sender = (doc: FirestoreDocument) => (decodeDialog(doc, 'me').summary as DialogSummary & { topSenderId?: string }).topSenderId

test('the room document as the server writes it (no lastSenderLineAt): the sender of a group\'s line', () => {
  assert.equal(sender(chat({})), 'u2')
  assert.equal('lastSenderLineAt' in (chat({}).fields as object), false)
  assert.equal(sender(chat({ lastSenderId: { stringValue: 'me' } })), 'me', 'this account\'s own')
  assert.equal(sender(chat({}, 'direct')), undefined, 'a 1:1')
  assert.equal(sender(chat({ lastSenderId: undefined })), undefined, 'a line written before the server kept it, or with no sender')
  assert.equal(sender(chat({ lastSenderId: { stringValue: 'system' } })), undefined, 'the system')
  assert.equal(sender(chat({ lastSenderType: { stringValue: 'channel_post' } })), undefined, 'a channel post\'s mirror')
  assert.equal(sender(chat({ lastMessage: { stringValue: '__deleted__:x' } })), undefined, 'a deleted line')
  assert.equal(sender(chat({ lastMessage: { stringValue: '' }, lastMessageType: { stringValue: 'autoDeletePolicy' }, lastSystemEvent: { mapValue: { fields: { kind: { stringValue: 'autoDeletePolicy' }, seconds: { integerValue: '86400' } } } } })), undefined, 'the auto-delete notice')
  assert.equal(sender(chat({ lastMessageType: { stringValue: 'memberAdded' }, lastSystemEvent: { mapValue: { fields: { kind: { stringValue: 'memberAdded' }, actorUid: { stringValue: 'u2' }, targetUids: members('u3') } } } })), undefined, 'a member notice')
})

const at = (seconds: number, id: string): MessagePosition => ({ seconds, nanoseconds: 0, id })
const row = (extra: Partial<DialogSummary> = {}) => ({ ...decodeDialog(chat({}), 'me').summary, ...extra }) as DialogSummary & { topSenderId?: string }
test('this device\'s own lines carry their sender: the next message after one deleted, hidden or expired', async () => {
  const tops = new ChatListTops(), summary = row()
  tops.apply(summary)
  assert.ok(tops.replace('c1', { preview: '그 전 글', position: at(5, 'm5'), fromMe: false, messageId: 'm5', senderId: 'u3' } as never))
  const next = row(); tops.apply(next)
  assert.equal(next.preview, '그 전 글'); assert.equal(next.topSenderId, 'u3')
  const hidden = new HiddenRowLines({ has: (_chat, id) => id === 'top', count: () => 1 }, async () => [], () => {})
  const covered = row({ topMessageId: 'top' })
  hidden.apply(covered, { ready: true, newerAvailable: false, hasMore: false, count: 1, line: () => ({ preview: '남은 글', position: at(4, 'm4'), fromMe: true, messageId: 'm4', senderId: 'me' }) as never })
  assert.equal(covered.topSenderId, 'me')
  const empty = row({ topMessageId: 'top' })
  hidden.apply(empty, { ready: true, newerAvailable: false, hasMore: false, count: 0, line: () => { throw new Error('none') } })
  assert.equal(empty.topSenderId, undefined, 'no line, no sender')
  const ran = row({ top: at(9, 'c1') })
  expiredTop(ran, 1, 2, { messages: [{ position: at(6, 'm6'), text: '열린 방 글' }], newerAvailable: false, ready: true, preview: () => '열린 방 글', mine: () => false, sender: () => 'u3' } as never)
  assert.equal(ran.topSenderId, 'u3', 'the open history\'s next message')
  const none = row({ top: at(9, 'c1') }); expiredTop(none, 1, 2, null); assert.equal(none.topSenderId, undefined)
  const expired = new ExpiredRowLines({ has: () => false, count: () => 0 }, async () => [{ preview: '그 앞', position: at(3, 'm3'), fromMe: false, messageId: 'm3', senderId: 'u3' } as never], () => {})
  const gone = row(); expired.apply(gone, 'm9'); await new Promise(resolve => setImmediate(resolve))
  expired.apply(gone, 'm9'); assert.equal(gone.topSenderId, 'u3')
})

test('main: the name is «나», or the name this account saved, or the room\'s copy; none for a line with no sender', () => {
  const apply = (AccountSession.prototype as unknown as { applyNames(this: unknown, value: unknown): void }).applyNames
  const owner = Object.assign(Object.create(AccountSession.prototype), { profile: { uid: 'me' }, leftIn: new Map(), leftNames: { known: () => '', name: () => '' },
    contacts: { personName: (uid: string) => uid === 'u3' ? '저장한 이름' : '', personOfficial: () => null } })
  const value = (topSenderId?: string, preview = '안녕') => ({ summary: { ...row({ preview }), topSenderId }, participantNames: { me: '내 이름', u2: '방 사본 이름', u3: '옛 이름' } })
  const name = (v: ReturnType<typeof value>) => { apply.call(owner, v); return (v.summary as { topSender?: string }).topSender }
  assert.equal(name(value('me')), '나')
  assert.equal(name(value('u2')), '방 사본 이름')
  assert.equal(name(value('u3')), '저장한 이름')
  assert.equal(name(value(undefined)), undefined)
  assert.equal(name(value('u2', '')), undefined, 'no line to put it before')
})

test('the row: «{from}: » before the line, as the draft\'s «작성 중: »; typing and a draft stand in front of both', () => {
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(widget, /: <span className="dialog-row-preview ellipsis">\{secret \? tr\('이 기기에서는 열 수 없는 비밀 대화'\) : dialog\.preview \? <>\{dialog\.topSender && <span className="dialog-row-from">\{dialog\.topSender\}: <\/span>\}\{dialog\.preview\}<\/> : emptyRowLine\(dialog\)\}<\/span>\}/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  for (const line of [/preview: messageListPreview\(message\), position: message\.position, fromMe: message\.senderId === this\.profile\.uid, messageId: message\.id, senderId: rowSender\(message\)/,
    /preview: messageListPreview\(messages\[index\]!\), position: messages\[index\]!\.position, fromMe: messages\[index\]!\.senderId === this\.profile\.uid, messageId: messages\[index\]!\.id, senderId: rowSender\(messages\[index\]!\)/,
    /preview: messageListPreview\(next\), position: next\.position, fromMe: next\.senderId === this\.profile\.uid, messageId: next\.id, senderId: rowSender\(next\)/,
    /mine: index => snapshot\.messages\[index\]!\.senderId === this\.profile\.uid, sender: index => rowSender\(snapshot\.messages\[index\]!\)/]) assert.match(session, line)
})
