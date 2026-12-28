import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { eventAlarmShown, eventAlarmsLeft, eventFireAt } from '../../src/shared/chat-event'

const minute = 60_000, now = 1_800_000_000_000
const ids = (start: number): string[] => eventAlarmsLeft(start, now).map(option => option.id)

// #1073: «1시간 전» of an event ten minutes away was taken and never rang, with nothing said.
test('#1073 only the reminders still ahead are offered', () => {
  assert.deepEqual(ids(now + 10 * minute), ['none', 'atStart', 'minutes5'], 'ten minutes before is now')
  assert.deepEqual(ids(now + 10 * minute + 2001), ['none', 'atStart', 'minutes5', 'minutes10'])
  assert.deepEqual(ids(now + 2 * 24 * 60 * minute).length, 8, 'far away, every one')
  assert.deepEqual(ids(now - minute), ['none'], 'a start already past has none')
  assert.equal(ids(Number.NaN).length, 8, 'a start being typed takes nothing away')
})

test('#1073 a chosen reminder that is past shows as none, and what is shown is what rings', () => {
  assert.equal(eventAlarmShown('hour1', now + 10 * minute, now), 'none')
  assert.equal(eventAlarmShown('hour1', now + 90 * minute, now), 'hour1')
  assert.equal(eventFireAt(now + 10 * minute, eventAlarmShown('hour1', now + 10 * minute, now)), null)
  const box = readFileSync('src/renderer/src/history/event-box.tsx', 'utf8')
  assert.match(box, /<select className="text-input" value=\{shownAlarm\}/)
  assert.match(box, /eventAlarmsLeft\(startsAt, now\)\.map\(/)
  assert.match(box, /const fireAt = eventFireAt\(at, shownAlarm\)/)
})

test('#1073 a reminder that came due while its message was sent rings at once', async () => {
  const { EventReminders } = await import('../../src/main/accounts/event-reminders')
  const shown: string[] = []
  const reminders = new EventReminders((async (command: { kind: string }) => command.kind === 'event-reminders' ? [] : undefined) as never,
    { locked: () => false, show: content => { shown.push(content.chatId); return () => {} }, open: () => {} })
  await reminders.add({ id: 'm1', chatId: 'c1', title: '회의', eventStart: Date.now() + 5 * minute, fireAt: Date.now() - 500 })
  await reminders.add({ id: 'm2', chatId: 'c2', title: '회의', eventStart: Date.now() + 5 * minute, fireAt: Date.now() - 11 * minute })
  await new Promise(resolve => setTimeout(resolve, 60))
  reminders.close()
  assert.deepEqual(shown, ['c1'], 'one long past does not')
})
