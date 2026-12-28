import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AccountNotifications, type NotificationContent } from '../../src/main/messaging/notifications'
import { InquiryNotifications, type InquiryNotice } from '../../src/main/accounts/inquiry-notifications'
import { markingAsRead, offlineIdleTimeout } from '../../src/main/platform/reading-idle'
import { accountMayRead } from '../../src/shared/reaction-seen'
import { defaultPreferences } from '../../src/shared/model'
import type { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'

// 0.241.55 notes line (다) (review 11-26 02:1x, reports/desktop/2026-11-26-day-1217-prefill.md §6): «자리를 비운 동안 화면에
// 열린 대화로 온 메시지는 읽음으로 처리되지 않고, 그 메시지 알림도 떠요». idle-read.test.ts holds the read half; this holds
// the notice half. A notice is held back only for the chat or inquiry room being read (notifications.ts judge 'foreground',
// inquiry-notifications.ts observe). «Being read» is the one read gate, canRead (index.ts) → canReadWindow → markingAsRead,
// which is closed while the person is away (tdesktop's markingAsRead needs !isIdle, mainwindow.cpp:597-607). So a message
// that comes to the open chat or room while the person is away notifies, as one to any other chat does.
const away = offlineIdleTimeout + 1000

// The gate exactly as main builds it: index.ts canRead = accountMayRead(canReadWindow(), active, uid) with canReadWindow =
// markingAsRead({ inFront, menuOpen, idleMs }); session.ts gives the notices foreground = canRead() && the open one.
function canRead(idleMs: number): () => boolean {
  return () => accountMayRead(markingAsRead({ inFront: true, menuOpen: false, idleMs }), 'me', 'me')
}

const dialog = (id: string) => ({ summary: { id, version: '1:0', kind: 'direct', title: '친구', participantUids: ['me', 'peer'],
  preview: '', unreadCount: 1, markedUnread: false, readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null },
  cutoff: null, participantNames: { me: '나', peer: '친구' }, accountUid: 'me' }) as unknown as ReadDialog
const message = (chatId: string, id: string): FirestoreDocument => ({ name: `${documents}/chats/${chatId}/messages/${id}`, updateTime: { seconds: '2', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: '1750000000', nanos: 0 } }, senderId: { stringValue: 'peer' }, type: { stringValue: 'text' }, text: { stringValue: '안녕' }, status: { stringValue: 'sent' } } } as unknown as FirestoreDocument)

async function chatNotices(idleMs: number, open: string | null): Promise<NotificationContent[]> {
  const chatId = 'direct1', doc = message(chatId, 'm1'), shown: NotificationContent[] = []
  const reader = { query: async () => [doc], watch: () => () => {} } as unknown as FirestoreReader
  const read = canRead(idleMs)
  const notifications = new AccountNotifications('me', new AbortController().signal, () => ({ ready: true, reader, dialogs: new Map([[chatId, dialog(chatId)]]) }), {
    preferences: () => defaultPreferences, locked: () => false, appActive: () => true,
    foreground: (id: string) => read() && open === id,
    show: content => { shown.push(content); return () => {} }, open: () => {}, report: () => {}
  }, async () => true)
  notifications.receive({ chatId, id: 'm1' } as never)
  await new Promise(resolve => setTimeout(resolve, 600))
  await notifications.close()
  return shown
}

test('(다) chat: the chat open in the window in front notifies nothing while the person is there, and notifies while they are away', async () => {
  assert.equal((await chatNotices(0, 'direct1')).length, 0, 'the chat being read: held back as before')
  assert.equal((await chatNotices(away, 'direct1')).length, 1, 'the person away: the open chat\'s message notifies')
  assert.equal((await chatNotices(offlineIdleTimeout, 'direct1')).length, 1, 'away begins at the idle limit itself')
  assert.equal((await chatNotices(offlineIdleTimeout - 1000, 'direct1')).length, 0, 'just under it: still being read')
  assert.equal((await chatNotices(0, 'other')).length, 1, 'another chat open: it notifies anyway')
})

const room = (value: Partial<InquiryNotice> = {}): InquiryNotice =>
  ({ inquiryId: 'ch1_sub1', channelId: 'ch1', title: '민지', preview: '안녕하세요', at: 1_000, unread: 1, fromMe: false, ...value })

function inquiryNotices(idleMs: number, open: string | null): NotificationContent[] {
  const shown: NotificationContent[] = [], read = canRead(idleMs)
  const notifications = new InquiryNotifications({
    preferences: () => defaultPreferences, locked: () => false, appActive: () => true,
    foreground: (inquiryId: string) => read() && open === inquiryId,
    show: (content: NotificationContent) => { shown.push(content); return () => {} }, open: () => {}
  }, () => 1_000)
  notifications.observe([room({ at: 1_000 })])
  // Away, the room is not read (idle-read.test.ts ①), so its newest message stays unread.
  notifications.observe([room({ at: 2_000, unread: 1 })])
  return shown
}

test('(다) inquiry room: the room open in front notifies nothing while the person is there, and notifies while they are away', () => {
  assert.equal(inquiryNotices(0, 'ch1_sub1').length, 0, 'the room being read: held back as before')
  assert.equal(inquiryNotices(away, 'ch1_sub1').length, 1, 'the person away: the open room\'s message notifies')
  assert.equal(inquiryNotices(0, 'ch1_other').length, 1, 'another room open: it notifies anyway')
})

test('(다) main: both notices ask the one read gate, and that gate is closed while the person is away', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /const host = \{ \.\.\.events\.notifications,(?: preferences: \(\) => this\.accountPreferences\(\),)? foreground: \(chatId: string\) => events\.canRead\(\) && this\.selected\?\.dialog\.summary\.id === chatId(?:,\n\s+channelOnView: \(chatId: string\) => events\.canRead\(\) && this\.channelScreenOf\(chatId\))? \}/,
    'a chat\'s notice is held back only while the read gate is open on it')
  assert.match(session, /this\.notifications = new AccountNotifications\([^;]*\bhost\b/, 'the chat notices take that host')
  assert.match(session, /new InquiryNotifications\(\{ \.\.\.events\.notifications,(?: preferences: \(\) => this\.accountPreferences\(\),)?\s*foreground: inquiryId => events\.canRead\(\) && this\.channelInquiries\.openThreadId === inquiryId,/,
    'an inquiry room\'s notice is held back only while the read gate is open on it')
  const index = readFileSync('src/main/index.ts', 'utf8')
  assert.match(index, /canRead: \(\) => accountMayRead\(canReadWindow\(\), /, 'the session\'s read gate is the window\'s')
  assert.match(index, /function canReadWindow\(\): boolean \{\s*return markingAsRead\(\{ inFront: windowInFront\(\), menuOpen: contextMenus\.open, idleMs: powerMonitor\.getSystemIdleTime\(\) \* 1000 \}\)/,
    'the window\'s gate is closed while the system is idle')
})
