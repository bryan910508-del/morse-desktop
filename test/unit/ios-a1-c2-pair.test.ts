import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as range from '../../src/main/network/granted-range'
import * as notes from '../../src/renderer/src/app/entry-note'

// iOS night fixes pair (review 11:0x).
// A1 (iOS f6d59b4d): a video's read grant lives 60 s on the server; Desktop reuses one for ≈50 s by its age. That age was
// performance.now() — libuv's uv_hrtime, mach_absolute_time on macOS, which does not move while the Mac sleeps — so after a
// sleep a grant minutes old was taken as fresh and the next range met a 403 before asking again. iOS moved to a clock that
// goes on during sleep (CLOCK_MONOTONIC). Here: the larger of the monotonic and the wall time passed, never going back.
// (While a grant is renewed no range goes under the old one — every range awaits the grant being asked; unchanged.)
// C2 (iOS 85242fae): see entry-note.ts.
type Clock = (mono?: () => number, wall?: () => number) => () => number

test('A1: a grant\'s age goes on while the computer sleeps and never goes back', () => {
  const sleepAware = (range as unknown as { sleepAwareClock?: Clock }).sleepAwareClock
  assert.equal(typeof sleepAware, 'function', 'one clock for a grant\'s age')
  let mono = 1000, wall = 1_750_000_000_000
  const clock = sleepAware!(() => mono, () => wall)
  const start = clock()
  mono += 10_000; wall += 10_000
  assert.equal(clock() - start, 10_000, 'awake: both move together')
  wall += 600_000
  assert.equal(clock() - start, 610_000, 'asleep ten minutes: the monotonic clock stood still, the wall clock did not')
  wall -= 3_600_000
  assert.equal(clock() - start, 610_000, 'the wall clock set back an hour: the age does not go back')
  mono += 5_000
  assert.ok(clock() - start >= 610_000)
  const source = readFileSync('src/main/network/granted-range.ts', 'utf8')
  assert.match(source, /now: \(\) => number = grantAge,/, 'the grant\'s age is read on it')
})

test('C2: a notice\'s note is one account\'s open of one chat, and goes when anything else is shown', () => {
  const kept = (notes as unknown as { entryNoteKept?: (note: unknown, view: unknown) => unknown }).entryNoteKept
  const forOpen = (notes as unknown as { entryNoteFor?: (note: unknown, account: string, chat: string) => boolean }).entryNoteFor
  assert.equal(typeof kept, 'function'); assert.equal(typeof forOpen, 'function')
  const note = { accountUid: 'A', chatId: 'g1', messageId: 'm1' }
  assert.equal(forOpen!(note, 'A', 'g1'), true)
  assert.equal(forOpen!(note, 'B', 'g1'), false, 'the same group open in another account')
  assert.equal(forOpen!(note, 'A', 'g2'), false)
  assert.equal(kept!(note, { section: 'chats', chatId: 'g1', inquiry: null }), note, 'kept while its chat is shown')
  for (const view of [{ section: 'chats', chatId: 'g2', inquiry: null }, { section: 'chats', chatId: null, inquiry: null }, { section: 'channels', chatId: null, inquiry: null },
    { section: 'chats', chatId: 'g1', inquiry: { channelId: 'c', inquiryId: 'i' } }])
    assert.equal(kept!(note, view), null, JSON.stringify(view))
  const ui = readFileSync('src/renderer/src/app/ui.ts', 'utf8')
  assert.match(ui, /const note = entryNoteKept\(state\.entryMessage, state\)/, 'every change of the window checks it')
  assert.match(ui, /openChatAt\(accountUid: string, chatId: string, messageId: string\): void \{ controller\.openChat\(chatId\); set\(\{ entryMessage: \{ accountUid, chatId, messageId \} \}\) \}/)
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.equal((widget.match(/controller\.takeEntryMessage\(accountUid, chatId\)/g) ?? []).length, 2)
  assert.match(widget, /entryNoteFor\(entryMessage, accountUid, chatId\) && history\.status === 'ready'/)
})
