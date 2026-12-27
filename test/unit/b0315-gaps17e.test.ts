import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as format from '../../src/renderer/src/app/format'

// P2 gaps-17 #8 (reports/desktop/2026-12-06-p2-gaps-17.md, overnight «더») @42f8a36d4: in Saved Messages a forwarded message's time line is
// the original's — tdesktop's BottomInfo takes originalDate for one's own chat (history_view_bottom_info.cpp:759-764, ForwardedDate)
// and writes it with FormatDateTimeSavedFrom (ui/text/format_values.cpp:106-125): today «today at», yesterday «yesterday at», within a
// year month and day with the time, older with the year.
test('G17E-1 the saved-from time: today, yesterday, this year, older', () => {
  const saved = (format as unknown as Record<string, unknown>).savedFromTime as ((time: number, now: number) => string) | undefined
  assert.equal(typeof saved, 'function', 'format.ts savedFromTime')
  const now = new Date(2026, 11, 6, 9, 0).getTime()
  assert.match(saved!(new Date(2026, 11, 6, 8, 5).getTime(), now), /^오늘 /)
  assert.match(saved!(new Date(2026, 11, 5, 23, 10).getTime(), now), /^어제 /)
  assert.doesNotMatch(saved!(new Date(2026, 6, 2, 14, 5).getTime(), now), /2026|26\./, 'within a year: no year')
  assert.match(saved!(new Date(2024, 6, 2, 14, 5).getTime(), now), /2024/, 'older: the year')
})

test('G17E-2 the memo chat\'s forwarded message shows the original\'s time', () => {
  const message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(message, /const savedFrom = chatId === `memo_\$\{accountUid\}` && message\.forward\?\.date \? message\.forward\.date : null/)
  assert.match(message, /<time dateTime=\{new Date\(savedFrom \?\? time\)\.toISOString\(\)\}>\{savedFrom \? savedFromTime\(savedFrom\) : messageTime\(time\)\}<\/time>/)
  for (const file of ['en', 'ru', 'ja']) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, string>
    for (const key of ['오늘 {0}', '어제 {0}']) assert.ok(table[key], `${file}: ${key}`)
  }
})
