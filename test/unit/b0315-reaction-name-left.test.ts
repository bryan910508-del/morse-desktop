import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { defaultReactionSettings, ReactionNotifications, type ReactionHint } from '../../src/main/messaging/reaction-notifications'
import type { NotificationContent, NotificationHost } from '../../src/main/messaging/notifications'
import type { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import { defaultPreferences } from '../../src/shared/model'

// Review 12-05 09:28 ② (#187 observation): a reaction from someone who has left the group came as «새 반응» with no name —
// the room's names (participantNames) list only its members. tdesktop names the reacting user always: the user comes with
// the update and PeerData::name() is the saved contact name or else their own (history_item_helpers.cpp:1323-1338
// reaction.peer->asUser(), window/notifications_manager.cpp:1584-1587 reactionFrom->name() @42f8a36d4). Desktop takes the
// name this device knows (saved, then the public profile it already holds) and otherwise reads the person's public profile
// once; a withdrawn account or a failed read still announces, without a name.
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise(resolve => setImmediate(resolve)) }
const room = () => ({ summary: { id: 'g1', version: '1:0', kind: 'group', title: '시험 그룹', participantUids: ['me', 'other'], preview: '', unreadCount: 0, markedUnread: false,
  readPositions: { me: { at: 1750000300_000, id: 'zz' } }, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null,
  unseenReaction: { messageId: 'm1', emoji: '👍', reactionVersion: 1, actorUid: 'gone' } }, cutoff: null, participantNames: { me: '나', other: '남은 멤버' }, accountUid: 'me' }) as unknown as ReadDialog
const message: FirestoreDocument = { name: `${documents}/chats/g1/messages/m1`, updateTime: { seconds: '2', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: '1750000200', nanos: 0 } }, senderId: { stringValue: 'me' }, type: { stringValue: 'text' }, text: { stringValue: '내 글' },
    reactions: { mapValue: { fields: { '👍': { arrayValue: { values: [{ stringValue: 'gone' }] } } } } } } } as unknown as FirestoreDocument
const profile = (fields: Record<string, unknown>): FirestoreDocument => ({ name: `${documents}/publicProfiles/gone`, updateTime: { seconds: '1', nanos: 0 }, fields } as unknown as FirestoreDocument)
const hint: ReactionHint = { chatId: 'g1', messageId: 'm1', actorUid: 'gone', emoji: '👍', version: 1 }
function world(options: { saved?: string; profile?: FirestoreDocument | null | 'fail' }) {
  const shown: NotificationContent[] = [], read: string[] = []
  const reader = { query: async () => [message], watch: () => () => {},
    getDocument: async (path: string) => {
      read.push(path)
      if (path.includes('/contacts/')) return message
      if (path.endsWith('/publicProfiles/gone')) { if (options.profile === 'fail') throw new Error('offline'); return options.profile ?? null }
      return null
    } } as unknown as FirestoreReader
  const host: NotificationHost = { preferences: () => ({ ...defaultPreferences, showNotificationPreview: true }), locked: () => false, foreground: () => false, appActive: () => false,
    show: content => { shown.push(content); return () => {} }, open: () => {}, report: () => {}, withdrawn: () => {} }
  const reactions = new ReactionNotifications('me', new AbortController().signal,
    () => ({ ready: true, reader, dialogs: new Map([['g1', room()]]), reactions: defaultReactionSettings, name: (uid: string) => uid === 'gone' ? options.saved ?? '' : '' }),
    host, async () => true, () => 1_800_000_000_000)
  return { reactions, shown, read }
}

test('RN-1 a reaction from one who left the group names them by their public profile, read once', async () => {
  const { reactions, shown, read } = world({ profile: profile({ displayName: { stringValue: '지난 멤버' } }) })
  try {
    reactions.receive(hint); await tick()
    assert.equal(shown.length, 1)
    assert.match(shown[0]!.body, /^지난 멤버님이 👍 반응/)
    assert.equal(read.filter(path => path.endsWith('/publicProfiles/gone')).length, 1)
  } finally { reactions.close() }
})

test('RN-2 the name this device already knows (saved, or the profile it holds) comes first, with no read', async () => {
  const { reactions, shown, read } = world({ saved: '저장한 이름', profile: profile({ displayName: { stringValue: '지난 멤버' } }) })
  try {
    reactions.receive(hint); await tick()
    assert.match(shown[0]?.body ?? '', /^저장한 이름님이 👍 반응/)
    assert.deepEqual(read.filter(path => path.includes('/publicProfiles/')), [])
  } finally { reactions.close() }
})

test('RN-3 a withdrawn account or a failed read still announces, without a name', async () => {
  for (const answer of [profile({ displayName: { stringValue: '지난 멤버' }, accountDeleted: { booleanValue: true } }), 'fail' as const]) {
    const { reactions, shown } = world({ profile: answer })
    try {
      reactions.receive(hint); await tick()
      assert.equal(shown.length, 1, String(answer))
      assert.equal(shown[0]!.body, '새 반응')
    } finally { reactions.close() }
  }
})

test('RN-4 the account gives the notices its names (saved, then public profile)', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /reactions: this\.reactionSettingsRead \? [^\n]*, name: uid => this\.contacts\.personName\(uid\), hidden: /)
})
