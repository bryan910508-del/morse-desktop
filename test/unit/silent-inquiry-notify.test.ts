import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { InquiryNotifications, type InquiryNotice } from '../../src/main/accounts/inquiry-notifications'
import { defaultPreferences } from '../../src/shared/model'
import type { NotificationContent } from '../../src/main/messaging/notifications'

// Review 11:1x D2 (reports/desktop/2026-11-19-silent-notify.md): an inquiry message sent silently shows its banner with
// neither sound nor flash, as a chat's (D1, tdesktop notifications_manager.cpp:458-461). The server writes the room's
// `lastMessageIsSilent` — true, or no field (MorseIOS claude/server-silent-push c10963b1); a room without it, from an
// older server, rings as before.
const room = (value: Partial<InquiryNotice> = {}): InquiryNotice =>
  ({ inquiryId: 'ch1_sub1', channelId: 'ch1', title: '민지', preview: '안녕하세요', at: 1_000, unread: 1, fromMe: false, ...value })

function arrive(next: Partial<InquiryNotice>) {
  const shown: NotificationContent[] = []
  let flashes = 0
  const notifications = new InquiryNotifications({
    preferences: () => ({ ...defaultPreferences, notifications: true, flashOnNotification: true, notificationSound: true, notifyPersonal: true }),
    locked: () => false, appActive: () => false, foreground: () => false,
    show: content => { shown.push(content); return () => {} }, alert: () => { flashes++ }, open: () => {}
  }, () => 1_000)
  notifications.observe([room()])
  notifications.observe([room({ at: 2_000, ...next })])
  return { shown: shown.map(content => content.silent), flashes }
}

test('a silent inquiry message: the banner shows, with no sound and no flash', () => {
  assert.deepEqual(arrive({ silent: true }), { shown: [true], flashes: 0 })
})

test('any other inquiry message, or a room from a server that does not say: with its sound, and the window flashes', () => {
  assert.deepEqual(arrive({}), { shown: [false], flashes: 1 })
  assert.deepEqual(arrive({ silent: false }), { shown: [false], flashes: 1 })
})

test('the room line is read as the server writes it: true, else not silent', () => {
  const rows = readFileSync('src/main/accounts/inquiry-rows.ts', 'utf8')
  assert.match(rows, /silent: boolField\(f, 'lastMessageIsSilent'\)/)
})
