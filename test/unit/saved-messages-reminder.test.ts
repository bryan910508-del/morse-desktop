import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { isSavedMessages } from '../../src/shared/silent-send'
import en from '../../src/shared/i18n/en.json'
import ru from '../../src/shared/i18n/ru.json'

// Review 13:2x 덧: in Saved Messages tdesktop's schedule row reads «Set a reminder» (menu/menu_send.cpp:755-757
// lng_reminder_message) and its date box «Remind me on…» (history_view_schedule_box.cpp:346-348 lng_remind_title). Desktop
// names the row and the box alike, as it does «예약 전송», with iOS M0's words (chat.setReminder). The queue is the same.
test('Saved Messages is this account\'s memo chat only', () => {
  assert.equal(isSavedMessages('me', 'memo_me'), true)
  assert.equal(isSavedMessages('me', 'memo_other'), false)
  assert.equal(isSavedMessages('me', 'chat1'), false)
})

test('the row and the box say «리마인더 설정» there, «예약 전송» elsewhere; the send is the same', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /const scheduleLabel = isSavedMessages\(accountUid, chatId\) \? tr\('리마인더 설정'\) : tr\('예약 전송'\)/)
  assert.match(compose, /\{ label: scheduleLabel, icon: <Clock size=\{18\} \/>, onSelect: \(\) => showScheduleBox\(\(at, silent\) => \{ void sendLater\('scheduled', at, silent\) \}, scheduleLabel\) \}/)
  const deferred = readFileSync('src/renderer/src/history/deferred-send.tsx', 'utf8')
  assert.match(deferred, /export function showScheduleBox\(onPick: \(at: number, silent: boolean\) => void, title = tr\('예약 전송'\)\): void \{/)
  assert.match(deferred, /<Box title=\{title\} width=\{360\} onClose=\{close\} actions=\{bell\}/)
  assert.equal((en as Record<string, string>)['리마인더 설정'], 'Set a Reminder')
  assert.equal((ru as Record<string, string>)['리마인더 설정'], 'Установить напоминание')
})
