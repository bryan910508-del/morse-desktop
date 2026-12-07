import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { HistoryReader } from '../../src/main/accounts/history-reader'

// Self-review 4 S5 · S6 (reports/desktop/2026-11-14-self-review-4.md, review 10:3x): the window holds reading while main's
// unread wait is armed (B617) and lets go when the history's snapshot no longer says so (self-review 3 M1).
// S5: a history that failed published its error with the mark still on, and the end that followed was never published —
// fail() publishes in that state, the mark's end did not.
// S6: «최근 메시지로 이동» with no network moved the room (latest) but left the wait armed until the next live snapshot, so
// reading stayed held at the newest. tdesktop: a new show in the same history clears the delayed one
// (HistoryWidget::showHistory → clearDelayedShowAt, history_widget.cpp:3274-3280 · :3887-3897).
type Fake = { value: { unreadWait?: true }; closed: boolean; failed: boolean; published: number; publish: () => void; unreadWaiting: (waiting: boolean) => void }
const reader = (failed: boolean, closed = false): Fake => {
  const fake = Object.assign(Object.create(HistoryReader.prototype) as Fake, { value: { unreadWait: true as const }, closed, failed, published: 0 })
  fake.publish = () => { fake.published++ }
  return fake
}

test('S5: a failed history still says its unread wait is over', () => {
  const failed = reader(true)
  failed.unreadWaiting(false)
  assert.equal(failed.value.unreadWait, undefined)
  assert.equal(failed.published, 1, 'the error snapshot is published again without the mark')
  const closed = reader(false, true)
  closed.unreadWaiting(false)
  assert.equal(closed.published, 0, 'a closed history publishes nothing')
})

test('S6: moving to the newest lets the unread wait go, as the person\'s own move does', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  const latest = session.slice(session.indexOf('  latestHistory(chatId: string): HistorySnapshot {'), session.indexOf('  latestHistory(chatId: string): HistorySnapshot {') + 900)
  assert.match(latest, /this\.entryWait\.drop\(this\.selected\)\n    return this\.selected\.latest\(\)/)
})
