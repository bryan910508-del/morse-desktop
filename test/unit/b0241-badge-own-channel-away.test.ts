import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { accountBadgeState } from '../../src/shared/app-badge'
import { countedDialogs, discussionChatPrefix, ownerRowId } from '../../src/shared/channel-inquiries'
import type { DialogSummary } from '../../src/shared/model'

// A chat put away counts nothing in the app's number; this account's own channel put away left its discussion room's messages in it.
const room = (id: string, unread: number, extra: object = {}): DialogSummary => ({ id, kind: 'group', title: id, participantUids: ['me', 'ann'], createdBy: 'me', unreadCount: unread, archived: false, muted: false, ...extra }) as unknown as DialogSummary
const own = room(`${discussionChatPrefix}c1`, 4), theirs = room(`${discussionChatPrefix}c2`, 2, { createdBy: 'ann' }), chat = room('g', 3)
const count = (away: string[]): number => accountBadgeState('me', countedDialogs([own, theirs, chat], 'me', id => away.includes(id)), 'messages').count

test('the number leaves out the discussion room of an own channel that is put away, and nothing else', () => {
  assert.equal(count([]), 9)
  assert.equal(count([ownerRowId('c1')]), 5, 'its room is not counted')
  assert.equal(count([ownerRowId('c2')]), 9, 'somebody else\'s channel has no such row')
})
test('the window tells main which rows are put away, and what it kept is read as the mutes are', async () => {
  const kept = JSON.stringify({ [ownerRowId('c1')]: { archived: true }, [ownerRowId('c3')]: { muted: true }, 'odd key': { archived: true } })
  Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => kept, setItem() {}, removeItem() {} }, configurable: true })
  const rows = await import('../../src/renderer/src/dialogs/inquiry-row-state')
  assert.deepEqual(rows.archivedInquiryRowIds('me'), [ownerRowId('c1')]); assert.deepEqual(rows.mutedInquiryRowIds('me'), [ownerRowId('c3')])
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /handle\('inquiry-archive-state', \(uid, ids\) => \{ putAwayInquiryRows\.set\(identifier\(uid\), new Set\(inquiryMuteIds\(ids\)\)\); void publish\(\) \}\)/)
  assert.equal(main.split('badgeDialogs(').length - 1, 3, 'made once, used by the accounts list and the Dock')
})
