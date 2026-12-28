import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { discussionChatPrefix, foldOwnedDiscussions, ownDiscussions, ownerRowId, type InquiryRow } from '../../src/shared/channel-inquiries'
import type { DialogSummary } from '../../src/shared/model'
import { archiveLine, archiveNames } from '../../src/renderer/src/dialogs/archive-placement'

// Found reading 0.241.66 (12-27), and in every version before it: this account's own channel, put away, was in no list at all while it had no inquiry. Its row
// is made from its discussion room, and the archive made none; what was new there was counted on the app's icon and could be read nowhere.
const room = (channelId: string, unreadCount: number, extra: Partial<DialogSummary> = {}): DialogSummary => ({ id: `${discussionChatPrefix}${channelId}`, kind: 'group', discussion: true, channelId, createdBy: 'me',
  title: '내 채널', preview: '새 글', unreadCount, markedUnread: false, archived: false, participantUids: ['me'], top: null, ...extra }) as unknown as DialogSummary
const kept = (...ids: string[]) => (id: string) => ({ pinned: false, muted: false, unread: false, archived: ids.includes(id) }) as never

test('put away, the channel is what the archive holds, counts and names, with what its discussion room has', () => {
  const listed = [room('a', 2)], rows = foldOwnedDiscussions([] as InquiryRow[], ownDiscussions(listed, 'me', dialog => dialog.unreadCount))
  assert.deepEqual(rows.map(row => [row.id, row.title, row.unread]), [[ownerRowId('a'), '내 채널', 2]])
  assert.deepEqual(archiveLine(listed, rows, kept(ownerRowId('a')), 0), { count: 1, unread: 1 })
  assert.deepEqual(archiveNames(listed, rows, kept(ownerRowId('a')), 'me'), { names: [{ name: '내 채널', unread: true }], more: 0 })
  assert.equal(archiveLine(listed, rows, kept(), 0), null, 'not put away: no archive')
  // The room itself put away: a row of its own there, as before, and nothing of it in the channel's.
  assert.deepEqual(ownDiscussions([room('a', 2, { archived: true })], 'me', dialog => dialog.unreadCount), [])
  assert.deepEqual(ownDiscussions([room('a', 2, { createdBy: 'ann' })], 'me', dialog => dialog.unreadCount), [])
})

test('the list, the archive and their lines are made of the same rows', () => {
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(widget, /const channelRows = useMemo\(\(\) => foldOwnedDiscussions\(inquiryRows, ownDiscussions\(listed, accountUid, dialog => shownUnreadCount\(accountUid, dialog\)\)\)/)
  assert.match(widget, /archiveLine\(listed, channelRows, /); assert.match(widget, /archiveNames\(listed, channelRows, /); assert.match(widget, /const inquiries: Row\[\] = !inCustom \? channelRows\.flatMap\(/)
  assert.match(widget, /markAllReadEntry\('archive', listed\.filter\(dialog => dialog\.archived \|\| putAway\(dialog\)\)/)
})
