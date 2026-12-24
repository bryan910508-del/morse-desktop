import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { defaultReactionSettings, ReactionNotifications, type ReactionHint } from '../../src/main/messaging/reaction-notifications'
import type { NotificationContent, NotificationHost } from '../../src/main/messaging/notifications'
import type { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import { defaultPreferences } from '../../src/shared/model'

// Release security pass 12-01 (review 20:3x C ⓐ, 1-07): a reaction to a message of mine that I deleted for me only («나에게만
// 삭제») announced its words — the room still holds it for the other person, who may react to it. tdesktop has no such
// notification: a message deleted here is destroyed with its notifications (History::destroyMessage →
// notifications().clearFromItem, history/history.cpp:740-743 @42f8a36d4). Now a hidden message is not announced, and one
// shown is taken back when the message is hidden.
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(resolve => setImmediate(resolve)) }
const room = () => ({ summary: { id: 'c1', version: '1:0', kind: 'direct', title: '친구 방', participantUids: ['me', 'peer'], preview: '', unreadCount: 0, markedUnread: false,
  readPositions: { me: { at: 1750000300_000, id: 'zz' } }, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null,
  unseenReaction: { messageId: 'm1', emoji: '👍', reactionVersion: 1, actorUid: 'peer' } }, cutoff: null, participantNames: { me: '나', peer: '친구' }, accountUid: 'me' }) as unknown as ReadDialog
const doc: FirestoreDocument = { name: `${documents}/chats/c1/messages/m1`, updateTime: { seconds: '2', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: '1750000200', nanos: 0 } }, senderId: { stringValue: 'me' }, type: { stringValue: 'text' }, text: { stringValue: '지운 글' },
    reactions: { mapValue: { fields: { '👍': { arrayValue: { values: [{ stringValue: 'peer' }] } } } } } } } as unknown as FirestoreDocument
const hint: ReactionHint = { chatId: 'c1', messageId: 'm1', actorUid: 'peer', emoji: '👍', version: 1 }
function world(hiddenIds: Set<string>) {
  const shown: NotificationContent[] = [], withdrawn: string[] = []
  const reader = { query: async () => [doc], getDocument: async (path: string) => path.includes('/contacts/') ? doc : null, watch: () => () => {} } as unknown as FirestoreReader
  const host: NotificationHost = { preferences: () => ({ ...defaultPreferences, showNotificationPreview: true }), locked: () => false, foreground: () => false, appActive: () => false,
    show: content => { shown.push(content); return () => {} }, open: () => {}, report: () => {}, withdrawn: reason => { withdrawn.push(reason) } }
  const reactions = new ReactionNotifications('me', new AbortController().signal,
    () => ({ ready: true, reader, dialogs: new Map([['c1', room()]]), reactions: defaultReactionSettings, hidden: (chatId: string, id: string) => hiddenIds.has(`${chatId}|${id}`) }),
    host, async () => true, () => 1_800_000_000_000)
  return { reactions, shown, withdrawn }
}

test('H-1 a reaction to a message I deleted for me only is not announced, its words least of all', async () => {
  const { reactions, shown } = world(new Set(['c1|m1']))
  try {
    reactions.receive(hint); await tick()
    assert.deepEqual(shown, [])
  } finally { reactions.close() }
})

test('H-2 one shown is taken back when I delete the message for me; another message goes on as before', async () => {
  const hidden = new Set<string>()
  const { reactions, shown, withdrawn } = world(hidden)
  // A notice shown keeps an hour's timer: close() lets it go, whatever the test found (the first red ran until its limit).
  try {
    reactions.receive(hint); await tick()
    assert.equal(shown.length, 1, 'announced while the message is mine to see')
    hidden.add('c1|m1')
    reactions.resume('list')
    assert.ok(withdrawn.some(reason => reason.endsWith(':hidden')), JSON.stringify(withdrawn))
  } finally { reactions.close() }
})

test('H-3 the account gives the notices its «deleted for me» set', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /, hidden: \(chatId, messageId\) => this\.hiddenMessages\.has\(chatId, messageId\) \}\), host, claim\)/)
})
