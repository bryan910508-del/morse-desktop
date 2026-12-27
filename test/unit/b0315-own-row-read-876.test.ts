import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import { readShownInquiryRow } from '../../src/renderer/src/dialogs/inquiry-row-read'
import { shownUnreadCount } from '../../src/renderer/src/dialogs/dialog-overrides'
import { discussionChatPrefix, foldOwnedDiscussions, ownedChannelDiscussion, ownerRowId, subscriberRowId, type InquiryRow } from '../../src/shared/channel-inquiries'
import type { DialogSummary } from '../../src/shared/model'

// #876 (iOS 12-24): my own channel's row counts its inquiries and its discussion room, and «읽음으로 표시» read the inquiries only — with something
// new in the discussion alone the number stayed.
const discussion = (channelId: string, unreadCount: number, extra: Partial<DialogSummary> = {}): DialogSummary => ({ id: `${discussionChatPrefix}${channelId}`, kind: 'group', discussion: true, channelId,
  createdBy: 'me', title: '내 채널', preview: '', unreadCount, markedUnread: false, archived: false, pinned: false, version: '1.0', pinVersion: '', participantUids: ['me'], ...extra }) as unknown as DialogSummary
const own = (channelId: string, unread: number): InquiryRow => ({ id: ownerRowId(channelId), kind: 'ownerFolder', channelId, inquiryId: null, title: '내 채널', preview: '', lastMessageAt: 1, unread, rooms: 1 })
const shown = (rows: InquiryRow[], dialogs: DialogSummary[], channelId: string): InquiryRow => foldOwnedDiscussions(rows, dialogs.flatMap(dialog => {
  const channel = dialog.archived ? '' : ownedChannelDiscussion(dialog, 'me'); return channel ? [{ channelId: channel, title: dialog.title, preview: '', at: 1, unread: shownUnreadCount(dialog) }] : []
})).find(row => row.channelId === channelId)!
let calls: string[] = []
;(globalThis as unknown as { window: Record<string, unknown> }).window.morse = {
  setManualUnread: async (_uid: string, change: { chatId: string; markedUnread: boolean }) => { calls.push(`chat ${change.chatId} ${change.markedUnread}`) },
  readInquiryRow: async (_uid: string, id: string) => { calls.push(`row ${id}`); return 1 } }
const press = async (rows: InquiryRow[], dialogs: DialogSummary[], channelId: string, archive = false): Promise<string[]> => { calls = []; await readShownInquiryRow('me', shown(rows, dialogs, channelId), rows, dialogs, archive); return calls }

test('something new in the discussion alone: reading the row reads the discussion room, and the number goes at once', async () => {
  const rows = [own('a', 0)], dialogs = [discussion('a', 3), discussion('z', 5)]
  assert.equal(shown(rows, dialogs, 'a').unread, 3)
  assert.deepEqual(await press(rows, dialogs, 'a'), [`chat ${discussionChatPrefix}a false`])
  assert.equal(shown(rows, dialogs, 'a').unread, 0); assert.equal(shown(rows, dialogs, 'z').unread, 5, 'another channel’s stays')
})

test('both, a channel with no inquiries yet, one marked by hand, and nothing in the discussion', async () => {
  assert.deepEqual((await press([own('b', 2)], [discussion('b', 1)], 'b')).sort(), [`chat ${discussionChatPrefix}b false`, `row ${ownerRowId('b')}`])
  assert.deepEqual(await press([], [discussion('c', 4)], 'c'), [`chat ${discussionChatPrefix}c false`])
  assert.deepEqual(await press([own('d', 0)], [discussion('d', 0, { markedUnread: true })], 'd'), [`chat ${discussionChatPrefix}d false`])
  assert.deepEqual(await press([own('e', 2)], [discussion('e', 0)], 'e'), [`row ${ownerRowId('e')}`])
})

test('what the row does not show is not read: a room put away, someone else’s channel, the archive’s row', async () => {
  assert.deepEqual(await press([own('f', 1)], [discussion('f', 4, { archived: true })], 'f'), [`row ${ownerRowId('f')}`])
  const theirs: InquiryRow = { ...own('g', 1), id: subscriberRowId('q'), kind: 'subscriber', inquiryId: 'q' }
  calls = []; await readShownInquiryRow('me', theirs, [theirs], [discussion('g', 4)], false); assert.deepEqual(calls, [`row ${subscriberRowId('q')}`])
  assert.deepEqual(await press([own('h', 1)], [discussion('h', 4)], 'h', true), [`row ${ownerRowId('h')}`])
})

test('the row’s menu reads it so', () => {
  assert.match(readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8'), /if \(unread && inquiry\.unread > 0\) void readShownInquiryRow\(accountUid, inquiry, inquiryRows, listed, archived\)/)
})
