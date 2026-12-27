import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AccountNotifications } from '../../src/main/messaging/notifications'
import { defaultPreferences } from '../../src/shared/model'
import type { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'

// backlog #209 (review 12-06 14:08 ⑤, P2 gaps-12 #4) @42f8a36d4: several messages forwarded at once were a notification each (up
// to twelve). tdesktop makes them one: forwarded messages of one sender in one chat, each within 2 s of the one before, are
// grouped (window/notifications_manager.cpp:847-910), shown once no more came for a second (kWaitingForAllGroupedDelay :65,
// :926-944) as «{count} forwarded messages» (:1601-1611, lng_forward_messages) — the notification of the last of them.
const at: Record<string, number> = { f1: 1750000200, f2: 1750000200, f3: 1750000201, f4: 1750000230, t5: 1750000231 }
const name = (id: string): string => `${documents}/chats/c1/messages/${id}`
const forwarded = { forwardInfo: { mapValue: { fields: { fromUid: { stringValue: 'uid_original_1' }, fromName: { stringValue: '원래 보낸 이' }, v: { integerValue: '1' } } } } }
const doc = (id: string): FirestoreDocument => ({ name: name(id), updateTime: { seconds: '2', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(at[id]), nanos: 0 } }, senderId: { stringValue: 'peer' }, type: { stringValue: 'text' }, text: { stringValue: `글 ${id}` },
    status: { stringValue: 'sent' }, ...(id.startsWith('f') ? forwarded : {}) } } as unknown as FirestoreDocument)
const dialog = () => ({ summary: { id: 'c1', version: '1:0', kind: 'direct', title: '친구', participantUids: ['me', 'peer'],
  preview: '', unreadCount: 3, markedUnread: false, readPositions: { me: { at: 1750000100_000, id: 'zz' } }, readSync: { status: 'ready' },
  pinned: false, pinVersion: '', muted: false, archived: false, top: null }, cutoff: null, participantNames: { me: '나', peer: '친구' }, accountUid: 'me' }) as unknown as ReadDialog
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

function world() {
  const shown: string[] = [], closed: string[] = [], withdrawn: string[] = []
  const watchers = new Map<string, (rows: Map<string, FirestoreDocument>) => void>()
  const docs = new Map(Object.keys(at).map(id => [name(id), doc(id)]))
  const reader = {
    query: async (_parent: string, query: { where: { fieldFilter: { value: { referenceValue: string } } } }) => { const row = docs.get(query.where.fieldFilter.value.referenceValue); return row ? [row] : [] },
    watch: (target: { documents: { documents: string[] } }, _signal: unknown, events: { snapshot(rows: Map<string, FirestoreDocument>): void }) => { watchers.set(target.documents.documents[0]!, events.snapshot); return () => {} }
  } as unknown as FirestoreReader
  const notifications = new AccountNotifications('me', new AbortController().signal, () => ({ ready: true, reader, dialogs: new Map([['c1', dialog()]]) }), {
    preferences: () => ({ ...defaultPreferences, showNotificationPreview: true }), locked: () => false, foreground: () => false, appActive: () => false, canReply: () => true,
    show: content => { shown.push(content.body); return () => { closed.push(content.body) } },
    open: () => {}, report: () => {}, withdrawn: reason => { withdrawn.push(reason) }, reply: () => {}, read: () => {}
  }, async () => true)
  const deliver = async (...ids: string[]) => { for (const id of ids) { notifications.receive({ chatId: 'c1', id } as never); await sleep(60) } }
  return { shown, closed, withdrawn, watchers, notifications, deliver }
}

test('F209-1 three forwarded at once from one person are one notification, «전달된 메시지 3개», shown after they stop', async () => {
  const w = world()
  try {
    await w.deliver('f1', 'f2', 'f3')
    await sleep(2000)
    assert.deepEqual(w.shown, ['전달된 메시지 3개'])
    assert.deepEqual([...w.watchers.keys()], [name('f3')], 'it is the last one\'s: its edit or deletion takes it away')
    w.watchers.get(name('f3'))!(new Map())
    assert.deepEqual(w.closed, ['전달된 메시지 3개'])
  } finally { await w.notifications.close() }
})

test('F209-2 one forwarded alone keeps its words; a later forward past 2 s and a plain message are their own', async () => {
  const w = world()
  try {
    await w.deliver('f3', 'f4')
    await sleep(2000)
    await w.deliver('t5')
    await sleep(1200)
    assert.deepEqual(w.shown, ['글 f3', '글 f4', '글 t5'])
  } finally { await w.notifications.close() }
})

test('F209-3 a group waiting is shown at once when another kind of message comes, before it', async () => {
  const w = world()
  try {
    await w.deliver('f1', 'f2', 't5')
    await sleep(1600)
    assert.deepEqual(w.shown, ['전달된 메시지 2개', '글 t5'])
  } finally { await w.notifications.close() }
})

test('F209-4 the words: a group is its count, with no words when the preview is off; an edit check compares the same text', () => {
  const source = readFileSync('src/main/messaging/notifications.ts', 'utf8')
  assert.match(source, /export function noticeText\(message: ChatMessage, doc: FirestoreDocument, chatTitle: string, view: NotifyView, forwarded = 1\)/)
  assert.match(source, /tr\('전달된 메시지 \{0\}개', \[forwarded\]\)/)
  assert.match(source, /const text = noticeText\(message, of, entry\.title, entry\.detailed, entry\.forwarded\)/)
  for (const locale of ['en', 'ru', 'ja']) assert.ok(JSON.parse(readFileSync(`src/shared/i18n/${locale}.json`, 'utf8'))['전달된 메시지 {0}개'], locale)
})
