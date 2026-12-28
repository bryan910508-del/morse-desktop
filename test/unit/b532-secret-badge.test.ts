import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accountBadgeState, appBadgeState } from '../../src/shared/app-badge'
import type { DialogSummary } from '../../src/shared/model'

// B532 (review 11-03 10:5x): a secret chat (v1, a chats/{id} room of type secret) counts like a 1:1, as Telegram-Android
// and Telegram-iOS count it; its unreadCount is the server's own, raised and recounted as a 1:1's.
const dialog = (id: string, kind: 'direct' | 'group' | 'secret', unreadCount: number, extra: Partial<DialogSummary> = {}): DialogSummary =>
  ({ id, kind, unreadCount, markedUnread: false, muted: false, archived: false, service: false, participantUids: ['me', 'peer'], ...extra } as unknown as DialogSummary)
const prefs = (patch: Record<string, unknown> = {}) => ({ showUnreadBadge: true, badgeMode: 'messages' as const, badgeIncludeMuted: true, notifyPersonal: true, notifyGroup: true, ...patch })
const me = (dialogs: DialogSummary[]) => [{ uid: 'me', dialogs }]
const secret = (unread: number, extra: Partial<DialogSummary> = {}) => dialog('s', 'secret', unread, extra)

// Decide-86c X6 (review 12-16 14:2x (가)) replaces B532 on Desktop: this app cannot open a v1 secret chat nor read it, so its
// count would never clear here; it stays out of the badge, by messages or as one chat, a mark included.
test('a secret chat is out of the badge, by messages or as one chat, and a mark too', () => {
  const rows: [Record<string, unknown>, DialogSummary[], { count: number; muted: boolean }][] = [
    [{}, [secret(2)], { count: 0, muted: false }],
    [{}, [dialog('d', 'direct', 1), secret(2)], { count: 1, muted: false }],
    [{ badgeMode: 'chats' }, [dialog('d', 'direct', 1), secret(2)], { count: 1, muted: false }],
    [{}, [secret(0, { markedUnread: true })], { count: 0, muted: false }],
    [{}, [secret(0)], { count: 0, muted: false }]
  ]
  for (const [patch, dialogs, expected] of rows) assert.deepEqual(appBadgeState(prefs(patch), me(dialogs), true), expected, JSON.stringify([patch, dialogs.map(d => d.id)]))
})

test('a muted secret chat stays out too; the others count as before', () => {
  assert.deepEqual(appBadgeState(prefs(), me([secret(2, { muted: true })]), true), { count: 0, muted: false })
  assert.deepEqual(appBadgeState(prefs({ notifyPersonal: false, badgeIncludeMuted: false }), me([secret(2), dialog('g', 'group', 1)]), true), { count: 1, muted: false })
})

test('the accounts list counts the same', () => {
  assert.deepEqual(accountBadgeState('me', [secret(2), dialog('d', 'direct', 1)], 'messages'), { count: 1, muted: false })
})
