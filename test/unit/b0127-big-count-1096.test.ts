import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { rowUnreadText } from '../../src/renderer/src/app/format'

// #1096 (the user 12-27 14:24 «권장대로해라»): a list row's number as the iPhone draws it. The table is the iPhone's own test
// (MorseMessengerModelTests MorseListUnreadBadgeCountTests), so the two give one answer.
test('#1096 a row\'s unread count: whole to 999, then K and M, cut and not rounded', () => {
  for (const [count, text] of [[0, ''], [1, '1'], [99, '99'], [100, '100'], [250, '250'], [999, '999'], [1000, '1K'], [1099, '1K'], [1234, '1.2K'], [1999, '1.9K'], [12_345, '12.3K'],
    [999_999, '999.9K'], [1_000_000, '1M'], [1_250_000, '1.2M']] as const) assert.equal(rowUnreadText(count, '.'), text, String(count))
  assert.equal(rowUnreadText(1234, ','), '1,2K', 'the language\'s separator'); assert.equal(rowUnreadText(1234), '1.2K')
})
test('#1096 what is read aloud stays the whole number', () => {
  const list = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  for (const of of ['inquiry.unread', 'flags.unread']) assert.ok(list.includes(`aria-label={tr('읽지 않은 메시지 {0}개', [${of}])}>{rowUnreadText(${of})}`), of)
})
