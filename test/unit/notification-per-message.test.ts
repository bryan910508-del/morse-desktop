import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AccountNotifications, type NotificationActions } from '../../src/main/messaging/notifications'
import { defaultPreferences, type MessagePosition } from '../../src/shared/model'
import type { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'

// P2 gaps 11-27 #5 (review 14:4x «tdesktop 꼴로», deep queue 11-28 Desktop 2): every message keeps its own notification,
// as tdesktop's do — the request's identifier is the manager, the chat and the message
// (platform/mac/notifications_manager_mac_un.mm:431-435), so a chat's next message does not take the one before away.
// They go together when the chat is opened from one of them, replied to or marked read (Manager::notificationActivated
// → clearFromHistory, window/notifications_manager.cpp:1350-1358; notificationReplied reads the history to its end), or
// read (clearIncomingFromHistory, history.cpp:2300); one alone when its own message is edited or deleted (clearFromItem).
const at = (id: string): number => ({ m1: 1750000200, m2: 1750000210, m3: 1750000220 } as Record<string, number>)[id]!
const name = (id: string): string => `${documents}/chats/c1/messages/${id}`
const doc = (id: string, extra: Record<string, unknown> = {}): FirestoreDocument => ({ name: name(id), updateTime: { seconds: '2', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(at(id)), nanos: 0 } }, senderId: { stringValue: 'peer' }, type: { stringValue: 'text' }, text: { stringValue: `글 ${id}` },
    status: { stringValue: 'sent' }, ...extra } } as unknown as FirestoreDocument)
const dialog = () => ({ summary: { id: 'c1', version: '1:0', kind: 'direct', title: '친구', participantUids: ['me', 'peer'],
  preview: '', unreadCount: 3, markedUnread: false, readPositions: { me: { at: 1750000100_000, id: 'zz' } }, readSync: { status: 'ready' },
  pinned: false, pinVersion: '', muted: false, archived: false, top: null }, cutoff: null, participantNames: { me: '나', peer: '친구' }, accountUid: 'me' }) as unknown as ReadDialog
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const position = (id: string): MessagePosition => ({ seconds: at(id), nanoseconds: 0, id })

function world() {
  const shown: Array<{ body: string; click(): void; actions?: NotificationActions }> = [], closed: string[] = [], withdrawn: string[] = [], opened: string[] = []
  const read: unknown[] = []
  const watchers = new Map<string, (rows: Map<string, FirestoreDocument>) => void>()
  const docs = new Map(['m1', 'm2', 'm3'].map(id => [name(id), doc(id)]))
  const reader = {
    query: async (_parent: string, query: { where: { fieldFilter: { value: { referenceValue: string } } } }) => { const row = docs.get(query.where.fieldFilter.value.referenceValue); return row ? [row] : [] },
    watch: (target: { documents: { documents: string[] } }, _signal: unknown, events: { snapshot(rows: Map<string, FirestoreDocument>): void }) => { watchers.set(target.documents.documents[0]!, events.snapshot); return () => {} }
  } as unknown as FirestoreReader
  const dialogs = new Map([['c1', dialog()]])
  const notifications = new AccountNotifications('me', new AbortController().signal, () => ({ ready: true, reader, dialogs }), {
    preferences: () => ({ ...defaultPreferences, showNotificationPreview: true }), locked: () => false, foreground: () => false, appActive: () => false, canReply: () => true,
    show: (content, click, _dismiss, actions) => { shown.push({ body: content.body, click, actions }); return () => { closed.push(content.body) } },
    open: chatId => { opened.push(chatId) }, report: () => {}, withdrawn: reason => { withdrawn.push(reason) },
    reply: () => {}, read: (...args) => { read.push(args) }
  }, async () => true)
  const deliver = async (...ids: string[]) => { for (const id of ids) { notifications.receive({ chatId: 'c1', id } as never); await sleep(500) } }
  return { shown, closed, withdrawn, opened, read, watchers, notifications, deliver }
}

test('a chat\'s second message is a second notification; the first stays', async () => {
  const w = world()
  try {
    await w.deliver('m1', 'm2', 'm3')
    assert.deepEqual(w.shown.map(item => item.body), ['글 m1', '글 m2', '글 m3'])
    assert.deepEqual(w.closed, [], 'none taken back by the next one')
  } finally { await w.notifications.close() }
})

test('opening the chat from one of them takes all of the chat\'s away (clearFromHistory)', async () => {
  const w = world()
  try {
    await w.deliver('m1', 'm2')
    w.shown[0]!.click()
    assert.deepEqual(w.opened, ['c1'])
    assert.deepEqual([...w.closed].sort(), ['글 m1', '글 m2'])
    assert.deepEqual(w.withdrawn, ['clicked', 'clicked'])
  } finally { await w.notifications.close() }
})

test('«읽음으로 표시» on one reads the chat and takes all of them away', async () => {
  const w = world()
  try {
    await w.deliver('m1', 'm2')
    assert.deepEqual(w.closed, [], 'both shown')
    w.shown[1]!.actions!.read!()
    assert.equal(w.read.length, 1)
    assert.deepEqual([...w.closed].sort(), ['글 m1', '글 m2'])
  } finally { await w.notifications.close() }
})

test('a deleted message takes only its own notification away (clearFromItem)', async () => {
  const w = world()
  try {
    await w.deliver('m1', 'm2')
    w.watchers.get(name('m1'))!(new Map())
    assert.deepEqual(w.closed, ['글 m1'])
    assert.deepEqual(w.withdrawn, ['watch:gone'])
  } finally { await w.notifications.close() }
})

test('read here up to a message: those up to it go, a later one stays', async () => {
  const w = world()
  try {
    await w.deliver('m1', 'm2', 'm3')
    assert.deepEqual(w.closed, [], 'all three shown')
    w.notifications.observed('c1', position('m2'))
    assert.deepEqual([...w.closed].sort(), ['글 m1', '글 m2'])
    w.notifications.observed('c1', position('m3'))
    assert.deepEqual([...w.closed].sort(), ['글 m1', '글 m2', '글 m3'])
  } finally { await w.notifications.close() }
})

test('the source: the shown notifications are kept by chat and message, and the next message no longer replaces', () => {
  const source = readFileSync('src/main/messaging/notifications.ts', 'utf8')
  assert.doesNotMatch(source, /this\.remove\(hint\.chatId, 'replaced'\)/)
  assert.match(source, /const key = shownKey\(hint\.chatId, hint\.id\)/)
})
