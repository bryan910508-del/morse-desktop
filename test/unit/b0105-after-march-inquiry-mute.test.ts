// Carried from the line after March (tests of 5c85a1105).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// Q7 (gaps-73): «알림 끄기» on an inquiry row was kept in the window's storage only (inquiry-row-state.ts), and main's inquiry
// notifications never read it — a muted room still showed, flashed and rang. Telegram's muted peer announces nothing
// (notifications_manager.cpp skipNotification · Data::Session notifySettings); the window now tells main which rows are muted
// (a room's sub_inq_<inquiry> and an owner folder's own_inq_<channel>), for every signed-in account.
test('D73-Q7 a muted inquiry room or channel folder announces nothing', async () => {
  const { InquiryNotifications } = await import('../../src/main/accounts/inquiry-notifications')
  const { defaultPreferences } = await import('../../src/shared/model')
  const run = (muted: (inquiryId: string, channelId: string) => boolean) => {
    const shown: string[] = [], alerts: number[] = []
    let now = 1000
    const notices = new InquiryNotifications({ preferences: () => ({ ...defaultPreferences }), locked: () => false, appActive: () => false, foreground: () => false,
      muted, show: content => { shown.push(content.chatId); return () => {} }, alert: () => alerts.push(1), open: () => {} }, () => now)
    const room = (at: number) => ({ inquiryId: 'q1', channelId: 'c1', title: 'test', preview: 'hi', at, unread: 1, fromMe: false })
    notices.observe([room(500)]); now = 2000; notices.observe([room(1500)])
    return { shown: shown.length, alerts: alerts.length }
  }
  assert.deepEqual(run(() => false), { shown: 1, alerts: 1 })
  assert.deepEqual(run(inquiryId => inquiryId === 'q1'), { shown: 0, alerts: 0 }, 'the room muted')
  assert.deepEqual(run((_inquiryId, channelId) => channelId === 'c1'), { shown: 0, alerts: 0 }, 'the channel folder muted')
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /muted: \(inquiryId, channelId\) => \[subscriberRowId\(inquiryId\), ownerRowId\(channelId\)\]\.some\(id => events\.notifications\.mutedInquiryRow\?\.\(id\)\)/)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /handle\('inquiry-mutes', \(uid, ids\) => \{ mutedInquiryRows\.set\(identifier\(uid\), new Set\(inquiryMuteIds\(ids\)\)\) \}\)/)
  assert.match(main, /mutedInquiryRow: id => mutedInquiryRows\.get\(uid\)\?\.has\(id\) \?\? false/)
  const rows = readFileSync('src/renderer/src/dialogs/inquiry-row-state.ts', 'utf8')
  assert.match(rows, /export function mutedInquiryRowIds\(accountUid: string\): string\[\]/)
  assert.match(readFileSync('src/renderer/src/window/main-window.tsx', 'utf8'), /useInquiryMuteSync\(\)/)
})
