import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AccountNotifications, type NotificationContent } from '../../src/main/messaging/notifications'
import { defaultPreferences } from '../../src/shared/model'
import type { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'

// Review 06:0x D1 (reports/desktop/2026-11-19-silent-notify.md): a message sent silently still shows its notification,
// without its sound and without the flash or Dock bounce. tdesktop puts a silent one in no _whenAlerts (window/
// notifications_manager.cpp:458-461), and the flash (:750-763) and the sound (:764-781) come only from _whenAlerts; the
// toast shows with no sound id (:970-979).
const name = `${documents}/chats/c1/messages/m1`
const dialog = { summary: { id: 'c1', version: '1:0', kind: 'direct', title: '친구', participantUids: ['me', 'peer'],
  preview: '', unreadCount: 1, markedUnread: false, readPositions: { me: { at: 1750000100_000, id: 'zz' } }, readSync: { status: 'ready' },
  pinned: false, pinVersion: '', muted: false, archived: false, top: null }, cutoff: null, participantNames: { me: '나', peer: '친구' }, accountUid: 'me' } as unknown as ReadDialog
const message = (silent: boolean): FirestoreDocument => ({ name, updateTime: { seconds: '2', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: '1750000200', nanos: 0 } }, senderId: { stringValue: 'peer' }, type: { stringValue: 'text' }, text: { stringValue: '안녕' },
    status: { stringValue: 'sent' }, ...(silent ? { isSilent: { booleanValue: true } } : {}) } } as unknown as FirestoreDocument)
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

async function arrive(silent: boolean) {
  const shown: NotificationContent[] = []
  let flashes = 0
  const reader = { query: async () => [message(silent)], watch: () => () => {} } as unknown as FirestoreReader
  const notifications = new AccountNotifications('me', new AbortController().signal, () => ({ ready: true, reader, dialogs: new Map([['c1', dialog]]) }), {
    preferences: () => ({ ...defaultPreferences, notifications: true, flashOnNotification: true, notificationSound: true }), locked: () => false, foreground: () => false, appActive: () => false,
    show: content => { shown.push(content); return () => {} }, open: () => {}, report: () => {}, withdrawn: () => {}, alert: () => { flashes++ }
  }, async () => true)
  notifications.receive({ chatId: 'c1', id: 'm1' } as never)
  await sleep(600)
  await notifications.close()
  return { shown: shown.map(content => content.silent), flashes }
}

test('a silent message: shown, with no sound and no flash', async () => {
  assert.deepEqual(await arrive(true), { shown: [true], flashes: 0 })
})

test('any other message: shown with its sound, and the window flashes', async () => {
  assert.deepEqual(await arrive(false), { shown: [false], flashes: 1 })
})
