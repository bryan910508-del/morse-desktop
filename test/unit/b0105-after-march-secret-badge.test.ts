// Carried from the line after March (tests of d81135e18).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// X6 (gaps-79 X6; review (가)): an old (v1) secret chat's unread count never cleared on Desktop — it cannot open the chat, and a
// read sent from here would tell the other side «읽음» for messages no one saw. Now Desktop leaves such chats out of the app badge
// (Dock, taskbar, title, other accounts) and the folder tabs' counts; it never sends their read. The row keeps the server's count.
test('D86c-X6 a v1 secret chat is out of the badge and the tab counts, and its read is never sent', async () => {
  const { accountBadgeState } = await import('../../src/shared/app-badge')
  const row = (id: string, kind: 'direct' | 'secret', unreadCount: number) => ({ id, kind, unreadCount, muted: false, archived: false, service: false, markedUnread: false, participantUids: ['me', 'p'] }) as never
  assert.deepEqual(accountBadgeState('me', [row('a', 'direct', 2), row('s', 'secret', 5)], 'messages'), { count: 2, muted: false })
  assert.deepEqual(accountBadgeState('me', [row('s', 'secret', 5)], 'chats'), { count: 0, muted: false })
  assert.match(readFileSync('src/shared/app-badge.ts', 'utf8'), /if \(dialog\.kind === 'secret'\) continue/)
  const list = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.equal((list.match(/dialog\.kind !== 'secret' && shownUnreadCount\(accountUid, dialog\) > 0/g) ?? []).length, 2)
  assert.equal((list.match(/const unread = dialog\.kind === 'secret' \? 0 : shownUnreadCount\(accountUid, dialog\)/g) ?? []).length, 2)
  assert.match(readFileSync('src/main/messaging/read-sync.ts', 'utf8'), /dialog\.summary\.kind !== 'secret'/)
})
