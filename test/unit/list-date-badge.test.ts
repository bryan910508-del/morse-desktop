import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as format from '../../src/renderer/src/app/format'
import { locale } from '../../src/shared/i18n'

// Backlog #63 (review 11-27 13:0x): the chat list's time and unread count as Telegram Desktop draws them.
// - Time: Ui::FormatDialogsDate (ui/text/format_values.cpp:709-726 @42f8a36d4) — the clock for today *and* for anything in
//   the last 20 hours (kRecentlyInSeconds), the weekday within 7 days, else the short date. Desktop drew yesterday 23:00
//   as its weekday at 08:00 the next morning.
// - Count: Ui::FormatUnreadCounter (ui/unread_counter_format.cpp) — the wide list writes the whole number; only the narrow
//   list (avatars only, which Desktop has not) shortens. Desktop wrote «999+» past 999 in every list row.
const at = (iso: string): number => new Date(iso).getTime()

test('the clock for today and for the last twenty hours; the weekday within the week; the date before', () => {
  const now = at('2026-11-27T08:00:00')
  assert.equal(format.dialogTime(at('2026-11-27T07:30:00'), now), format.messageTime(at('2026-11-27T07:30:00')), 'today')
  assert.equal(format.dialogTime(at('2026-11-26T23:00:00'), now), format.messageTime(at('2026-11-26T23:00:00')), 'yesterday, 9 hours ago: the clock')
  assert.equal(format.dialogTime(at('2026-11-26T12:30:00'), now), format.messageTime(at('2026-11-26T12:30:00')), '19.5 hours ago: still the clock')
  assert.notEqual(format.dialogTime(at('2026-11-26T11:00:00'), now), format.messageTime(at('2026-11-26T11:00:00')), '21 hours ago: no longer the clock')
  const weekday = new Intl.DateTimeFormat(locale(), { weekday: 'short' })
  assert.equal(format.dialogTime(at('2026-11-26T11:00:00'), now), weekday.format(at('2026-11-26T11:00:00')))
  assert.equal(format.dialogTime(at('2026-11-21T09:00:00'), now), weekday.format(at('2026-11-21T09:00:00')), 'six days back')
  assert.notEqual(format.dialogTime(at('2026-11-20T09:00:00'), now), weekday.format(at('2026-11-20T09:00:00')), 'seven days back: the date')
})

test('the list writes the whole unread count, as Telegram\'s wide list does', () => {
  const counter = (format as Record<string, unknown>).unreadCounterText as ((count: number) => string) | undefined
  assert.equal(typeof counter, 'function', 'unreadCounterText')
  assert.deepEqual([0, 1, 999, 1000, 12345].map(counter!), ['', '1', '999', '1000', '12345'])
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8'), panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  for (const [name, source] of [['dialogs-widget', widget], ['channel-inquiry-panel', panel]] as const) assert.doesNotMatch(source, /'999\+'/, name)
  assert.match(widget, /\{unreadCounterText\(inquiry\.unread\)\}<\/span>/)
  assert.match(widget, /\{unreadCounterText\(flags\.unread\)\}<\/span>/)
  assert.match(panel, /\{unreadCounterText\(discussion\.unreadCount\)\}<\/span>/)
  assert.match(panel, /\{unreadCounterText\(item\.unread\)\}<\/span>/)
})
