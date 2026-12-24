import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { decodeMessage, documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'

// P2 gaps-23 ★10 (reports/desktop/2026-12-06-p2-gaps-23.md) @42f8a36d4: a location message read as the one italic word «위치».
// tdesktop draws the place's title (and address) in the bubble (history/view/media/history_view_location.cpp:144-156). The
// message carries it: `locationName` beside locationLat/Lng — iOS's chat message model (MorseMessenger/Models.swift, type
// location) and the server's one validator for every send (firebase/functions/morse-one-validator.test.js:14); Desktop read it
// only in an inquiry room (main/accounts/channel-inquiries.ts:165). The bubble now says «위치 · {이름}»; with no name, «위치».
const chatId = 'chat1', me = 'me', peer = 'peer'
const dialog = {
  summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount: 0, markedUnread: false,
    readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null },
  cutoff: null, participantNames: { [me]: 'me', [peer]: 'peer' }, accountUid: me
} as unknown as ReadDialog
const doc = (id: string, extra: Record<string, unknown>): FirestoreDocument => ({
  name: `${documents}/chats/${chatId}/messages/${id}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: '1750000000', nanos: 0 } }, senderId: { stringValue: peer }, text: { stringValue: '' }, status: { stringValue: 'sent' }, ...extra }
} as unknown as FirestoreDocument)

test('G23C-1 a location message keeps its place\'s name; another kind, or none, has none', () => {
  const place = decodeMessage(doc('l1', { type: { stringValue: 'location' }, locationLat: { doubleValue: 37.5665 }, locationLng: { doubleValue: 126.978 }, locationName: { stringValue: '  서울시청  ' } }), dialog)!
  assert.equal(place.kind, 'location'); assert.equal(place.place, '서울시청')
  assert.equal(decodeMessage(doc('l2', { type: { stringValue: 'location' } }), dialog)!.place, undefined)
  assert.equal(decodeMessage(doc('t1', { type: { stringValue: 'text' }, text: { stringValue: 'hi' }, locationName: { stringValue: 'x' } }), dialog)!.place, undefined)
})

test('G23C-2 the bubble: «위치 · {0}»', () => {
  const message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(message, /message\.kind === 'location' && message\.place \? tr\('위치 · \{0\}', \[message\.place\]\)/)
  for (const locale of ['en', 'ru', 'ja']) assert.ok(JSON.parse(readFileSync(`src/shared/i18n/${locale}.json`, 'utf8'))['위치 · {0}'], locale)
})
