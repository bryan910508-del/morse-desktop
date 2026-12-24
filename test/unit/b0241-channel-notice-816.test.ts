import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AccountNotifications, type NotificationContent } from '../../src/main/messaging/notifications'
import { defaultPreferences } from '../../src/shared/model'
import type { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'

// #816 (reports/marketing/2026-12-24-settings-text-facts.md, 7): a channel set to «알림 끄기» on the phone still announced its new posts
// here. The server keeps the setting for the phones (functions/index.js onChannelPostCreated: off or muted — no push, silent — no
// sound, users/{uid}/subscriptions/{channelId}.notificationMode); this window asks for it before it announces a post.
const text = (value: string) => ({ stringValue: value })
const row = (id: string, fields: Record<string, unknown>): FirestoreDocument => ({ name: `${documents}/chats/d1/messages/${id}`, updateTime: { seconds: '2', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: '1750000000', nanos: 0 } }, senderId: text('owner'), status: text('sent'), ...fields } } as unknown as FirestoreDocument)
const post = row('chpost_p1', { type: text('channelPost'), isSystem: { booleanValue: true }, text: text('새 글'), channelId: text('c1'), channelPostId: text('p1'), channelName: text('공지 채널') })
const comment = row('m1', { type: text('text'), text: text('토론방 글') })
const discussion = { summary: { id: 'd1', version: '1:0', kind: 'group', title: '토론방', participantUids: ['me', 'owner'], discussion: true, channelId: 'c1',
  preview: '', unreadCount: 1, markedUnread: false, readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null },
  cutoff: null, participantNames: { me: '나', owner: '운영자' }, accountUid: 'me' } as unknown as ReadDialog

async function arrive(doc: FirestoreDocument, read: () => Promise<FirestoreDocument | null>) {
  const shown: NotificationContent[] = [], asked: string[] = []
  let flashes = 0, claims = 0
  const reader = { query: async () => [doc], watch: () => () => {}, getDocument: (path: string) => { asked.push(path); return read() } } as unknown as FirestoreReader
  const notifications = new AccountNotifications('me', new AbortController().signal, () => ({ ready: true, reader, dialogs: new Map([['d1', discussion]]) }), {
    preferences: () => ({ ...defaultPreferences, notifications: true, flashOnNotification: true, notificationSound: true }), locked: () => false, foreground: () => false, appActive: () => false,
    show: content => { shown.push(content); return () => {} }, open: () => {}, report: () => {}, alert: () => { flashes++ }
  }, async () => { claims++; return true })
  notifications.receive({ chatId: 'd1', id: doc.name.slice(doc.name.lastIndexOf('/') + 1) } as never)
  await new Promise(resolve => setTimeout(resolve, 600))
  await notifications.close()
  return { silent: shown.map(content => content.silent), flashes, claims, asked }
}
const subscription = (mode?: string) => async (): Promise<FirestoreDocument> => ({ name: `${documents}/users/me/subscriptions/c1`, updateTime: { seconds: '1', nanos: 0 },
  fields: { channelId: text('c1'), ...(mode === undefined ? {} : { notificationMode: text(mode) }) } } as unknown as FirestoreDocument)
const asked = [`${documents}/users/me/subscriptions/c1`]

test('a channel whose notifications are off announces no post: no banner, no sound, no flash', async () => {
  assert.deepEqual(await arrive(post, subscription('off')), { silent: [], flashes: 0, claims: 0, asked })
  assert.deepEqual(await arrive(post, subscription('muted')), { silent: [], flashes: 0, claims: 0, asked }, 'the server takes «muted» as off')
})

test('a channel set to be quiet shows its post, with no sound and no flash', async () => {
  assert.deepEqual(await arrive(post, subscription('silent')), { silent: [true], flashes: 0, claims: 1, asked })
})

test('a channel left as it is, or one this account runs, is announced as before', async () => {
  for (const read of [subscription('on'), subscription(), subscription('later-value'), async () => null])
    assert.deepEqual(await arrive(post, read), { silent: [false], flashes: 1, claims: 1, asked })
})

test('a setting that cannot be read holds no post back', async () => {
  assert.deepEqual(await arrive(post, async () => { throw new Error('network') }), { silent: [false], flashes: 1, claims: 1, asked })
})

test('what people write in the channel’s discussion does not go by the channel’s setting', async () => {
  assert.deepEqual(await arrive(comment, subscription('off')), { silent: [false], flashes: 1, claims: 1, asked: [] })
})
