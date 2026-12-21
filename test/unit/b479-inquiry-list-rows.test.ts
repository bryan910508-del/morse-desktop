import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// #479 (12-21, reports/desktop/2026-12-21-479-inquiry-list.md): the channel's inquiry list opened its own listen of every room
// this account owns (500) each time, while the chat list's InquiryRows already listens to that very query for the session.
// tdesktop's list screens use the rows Data::Session holds (Dialogs::MainList, data_session.h) and fetch nothing again.
const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: () => new Promise(() => {}) }
const base = 1_790_000_000
const room = (id: string, channelId: string, at: number): FirestoreDocument => ({ name: `${documents}/channelInquiries/${id}`, updateTime: { seconds: String(base + at), nanos: 0 },
  fields: { channelOwnerId: { stringValue: 'me' }, subscriberId: { stringValue: `sub-${id}` }, channelId: { stringValue: channelId }, channelName: { stringValue: '채널' },
    subscriberName: { stringValue: `구독자 ${id}` }, lastMessage: { stringValue: `글 ${id}` }, lastMessageAt: { timestampValue: { seconds: String(base + at), nanos: 0 } },
    unreadForOwner: { integerValue: '0' } } } as unknown as FirestoreDocument)

function rig() {
  let watches = 0
  const reader = { watch: () => { watches++; return () => {} }, getDocument: async () => null, query: async () => [], close: () => {} }
  const inquiries = new ChannelInquiries('me', credentials, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => true, () => {}, async () => {}, async () => {})
  ;(inquiries as unknown as { reader: unknown }).reader = reader
  return { inquiries, watches: () => watches }
}

test('#479 the inquiry list opens ready at once from the rooms the chat list holds — no listen of its own', () => {
  const { inquiries, watches } = rig()
  let held = [room('a_1', 'ch-a', 2), room('b_1', 'ch-b', 3), room('a_2', 'ch-a', 1)]
  inquiries.ownerRooms = () => held
  inquiries.openList({ requestId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', channelId: 'ch-a' })
  const list = () => inquiries.snapshot!.list! as unknown as { status: string; items: { id: string }[] }
  assert.equal(list().status, 'ready'); assert.deepEqual(list().items.map(item => item.id), ['a_1', 'a_2'])
  assert.equal(watches(), 0, 'the same 500 rooms are not fetched a second time')
  held = [room('a_3', 'ch-a', 4), ...held]
  inquiries.ownerRoomsChanged()
  assert.deepEqual(list().items.map(item => item.id), ['a_3', 'a_1', 'a_2'], 'a change in the held rooms comes into the open list')
  inquiries.close()
})

test('#479 wired: the session hands the chat list\'s owner rooms to the inquiry list and tells it when they change', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /this\.channelInquiries\.ownerRooms = \(\) => this\.inquiryRows\.ownerRooms\(\)/)
  assert.match(session, /this\.inquiryRows\.ownerRowsChanged = \(\) => this\.channelInquiries\.ownerRoomsChanged\(\)/)
})
