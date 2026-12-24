import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import React, { type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import { listedPeoplePhotos } from '../../src/main/accounts/channel-people-photos'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { loadBlockedUsers } from '../../src/renderer/src/app/blocked-users'
import { desktop } from '../../src/renderer/src/app/store'
import { ui } from '../../src/renderer/src/app/ui'
import { showBlockedUsersBox } from '../../src/renderer/src/settings/security-boxes'
import type { GroupPhotoImage } from '../../src/shared/group-photo'
import type { DesktopSnapshot } from '../../src/shared/model'

// The review 12-24. #632: the owner of a channel saw the picture of whoever wrote to it by the copy the room keeps, also one that person hides
// (the subscribers' list has gone by their rule since #598). #634: the list of blocked people showed everybody's @id; an id is for friends only.
const external = React.useSyncExternalStore; Object.assign(React, { useSyncExternalStore: (subscribe: never, get: never) => external(subscribe, get, get) })
const text = (value: string) => ({ stringValue: value })
const credentials = { signal: new AbortController().signal, authorize: () => new Promise(() => {}) } as unknown as ReadCredentials
const room = (uid: string): FirestoreDocument => ({ name: `${documents}/channelInquiries/c1_${uid}`, updateTime: { seconds: '1', nanos: 0 }, createTime: { seconds: '1', nanos: 0 },
  fields: { channelOwnerId: text('me'), subscriberId: text(uid), channelId: text('c1'), channelName: text('채널'), subscriberName: text(uid), subscriberPhotoURL: text(`https://photo/${uid}`),
    lastMessage: text('물음'), lastMessageAt: { timestampValue: { seconds: '1790000000', nanos: 0 } }, unreadForOwner: { integerValue: '0' } } }) as unknown as FirestoreDocument
const settle = async (): Promise<void> => { for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve)) }

test('#632 who wrote to the channel is drawn by their own rule, in the list and at the head of the room, and saved without the room\'s copy', async () => {
  const asked: string[] = [], image = (uid: string, raw: string | null): GroupPhotoImage | null => { if (raw) asked.push(`${uid} ${raw}`); return raw ? { status: 'ready', url: raw, message: '' } : null }
  const contacts: Record<string, string> = { friend: 'https://photo/friend-now', hiding: '' }
  const inquiries = new ChannelInquiries('me', credentials, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => true, () => {}, async () => {}, async () => {}, () => false, async () => 'unconfirmed', () => false, () => room('stranger'))
  inquiries.people = listedPeoplePhotos('me', uid => contacts[uid], image)
  const inside = inquiries as unknown as { reader: unknown; list: unknown; showList(state: unknown, rooms: Iterable<FirestoreDocument>): void }
  inside.reader = { getDocument: async () => room('stranger'), query: async () => [], watch: () => () => {}, close: () => {} }
  const state = { request: { requestId: 'r', channelId: 'c1' }, value: { requestId: 'r', channelId: 'c1', status: 'loading', items: [], message: '' }, watch: null, stop: () => {} }
  inside.list = state; inside.showList(state, ['friend', 'hiding', 'stranger'].map(room))
  assert.deepEqual(Object.fromEntries(inquiries.snapshot!.list!.items.map(item => [item.peerUid, item.photo?.url ?? null])), { friend: 'https://photo/friend-now', hiding: null, stranger: null })
  inquiries.openThread({ requestId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', inquiryId: 'c1_stranger' }); await settle()
  const head = inquiries.snapshot!.thread!
  assert.equal(head.peerUid, 'stranger'); assert.equal(head.photo, null)
  assert.ok(!asked.some(line => /stranger|hiding/.test(line)), 'a picture not drawn is not read either')
  assert.deepEqual(inquiries.contactSource('c1_stranger', 'stranger'), { uid: 'stranger', userId: '', displayName: 'stranger', photoURL: '' })
  inside.list = null; inquiries.close()
  assert.match(readFileSync('src/main/accounts/session.ts', 'utf8'), /this\.channelInquiries\.people = this\.channels\.admins\.people = .*= listedPeoplePhotos\(/)
  assert.doesNotMatch(readFileSync('src/main/accounts/session.ts', 'utf8'), /this\.channelInquiries\.people = people/)
})

test('#634 a blocked person\'s @id is shown between friends only', async () => {
  const user = (uid: string) => ({ uid, userId: `${uid}2345`, displayName: uid })
  Object.assign((globalThis as unknown as { window: { morse: object } }).window, { morse: { blockedUsers: async () => [user('friend'), user('masked'), user('stranger')] } })
  desktop.replace({ revision: 1, activeAccountUid: 'me', dialogs: [], preferences: {}, contacts: { items: [{ uid: 'friend', displayName: 'friend', idShown: true }, { uid: 'masked', displayName: 'masked', idShown: false }], marks: {} } } as unknown as DesktopSnapshot)
  await loadBlockedUsers('me'); showBlockedUsersBox('me')
  const html = renderToStaticMarkup(ui().layers.at(-1)!.render(() => {}) as ReactElement)
  assert.match(html, /@friend2345/); assert.doesNotMatch(html, /masked2345|stranger2345/)
  assert.equal(html.match(/class="peer-row"/g)?.length, 3)
})
