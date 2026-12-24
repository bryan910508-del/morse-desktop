import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AccountNotifications } from '../../src/main/messaging/notifications'
import { defaultPreferences } from '../../src/shared/model'
import type { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'

// backlog #310 (review 22:3x): a shown notification was taken back whenever its message's watch started again (state loading a
// second time) — 7 of ≈380 withdrawals on this Mac's Desktop log 10-12…12-14 (tap-check.log notice-withdrawn watch:reset),
// with the message unread and unchanged. tdesktop takes one back only when its message is read, deleted or edited
// (notifications_manager.cpp:588-633). The watch listens again from its token: a message gone or edited meanwhile is told by
// the snapshot that follows, and takes the banner then; a watch that fails for good (error) still takes it.
const doc = { name: `${documents}/chats/c1/messages/m1`, updateTime: { seconds: '2', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: '1750000000', nanos: 0 } }, senderId: { stringValue: 'peer' }, type: { stringValue: 'text' },
    text: { stringValue: 'hello' }, status: { stringValue: 'sent' } } } as unknown as FirestoreDocument
const dialog = () => ({ summary: { id: 'c1', version: '1:0', kind: 'direct', title: 'peer', participantUids: ['me', 'peer'], preview: '', unreadCount: 1,
  markedUnread: false, readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null },
  cutoff: null, participantNames: { me: '나', peer: 'peer' }, accountUid: 'me' }) as unknown as ReadDialog
type Handlers = { state(value: string): void; snapshot(rows: Map<string, FirestoreDocument>): void }
async function shown() {
  const reasons: string[] = []
  let handlers: Handlers | null = null
  const reader = { query: async () => [doc], watch: (_t: unknown, _s: unknown, events: Handlers) => { handlers = events; events.state('loading'); return () => {} } } as unknown as FirestoreReader
  const notifications = new AccountNotifications('me', new AbortController().signal, () => ({ ready: true, reader, dialogs: new Map([['c1', dialog()]]) }), {
    preferences: () => ({ ...defaultPreferences }), locked: () => false, foreground: () => false, appActive: () => false,
    show: () => () => {}, open: () => {}, report: () => {}, withdrawn: reason => { reasons.push(reason) }
  }, async () => true)
  notifications.receive({ chatId: 'c1', id: 'm1' } as never)
  await new Promise(resolve => setTimeout(resolve, 600))
  return { notifications, reasons, events: () => handlers! }
}

test('#310 a watch listening again keeps the banner; the message gone meanwhile takes it when told; a failed watch still does', async () => {
  const a = await shown()
  try {
    a.events().state('loading'); a.events().state('loading')
    assert.deepEqual(a.reasons, [], 'listening again: the banner stays')
    a.events().snapshot(new Map([[doc.name, doc]]))
    assert.deepEqual(a.reasons, [], 'the same message: it stays')
    a.events().snapshot(new Map())
    assert.deepEqual(a.reasons, ['watch:gone'], 'gone meanwhile: taken when the snapshot tells it')
  } finally { await a.notifications.close() }
  const b = await shown()
  try { b.events().state('error'); assert.deepEqual(b.reasons, ['watch:error']) } finally { await b.notifications.close() }
  assert.doesNotMatch(readFileSync('src/main/messaging/notifications.ts', 'utf8'), /watch:reset/)
})
