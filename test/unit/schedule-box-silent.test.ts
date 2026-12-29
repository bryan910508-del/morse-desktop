import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { inquiryScheduleRequest } from '../../src/shared/channel-inquiries'
import { inquiryQueueFields } from '../../src/main/accounts/channel-inquiries'
import en from '../../src/shared/i18n/en.json'
import ru from '../../src/shared/i18n/ru.json'

// Review 17:2x ② (관찰 2): tdesktop's schedule box sends silently three ways (history_view_schedule_box.cpp @42f8a36d4):
// the bell at the top (NotifyToggleButton :210-237, added :427-432, its tooltip lng_schedule_notify_off / _on), the
// «Send without sound» menu on its Schedule button (SendMenu Type::SilentOnly :394-418), and Ctrl held on Schedule
// (:326-328). The box is the same for a reminder (Saved Messages): only its title differs (:346-348).
const box = readFileSync('src/renderer/src/history/deferred-send.tsx', 'utf8')

test('the box: a bell that turns silence on and off, saying what the recipient gets', () => {
  assert.match(box, /export function showScheduleBox\(onPick: \(at: number, silent: boolean\) => void, title = tr\('예약 전송'\)\): void \{/)
  assert.match(box, /aria-pressed=\{silent\} aria-label=\{tr\('무음 전송'\)\}/)
  assert.match(box, /silent \? tr\('받는 사람에게 소리 없이 알림이 가요'\) : tr\('받는 사람에게 알림이 가요'\)/)
  assert.equal((en as Record<string, string>)['받는 사람에게 소리 없이 알림이 가요'], 'Recipients will receive a silent notification.')
  assert.equal((en as Record<string, string>)['받는 사람에게 알림이 가요'], 'Recipients will be notified.')
  assert.ok((ru as Record<string, string>)['받는 사람에게 소리 없이 알림이 가요'] && (ru as Record<string, string>)['받는 사람에게 알림이 가요'])
})

test('the box: «무음 전송» on 완료\'s menu, and Ctrl (or ⌘) held on 완료', () => {
  assert.match(box, /onContextMenu=\{event => \{ event\.preventDefault\(\); popupMenu\.open\(pointFor\(event, event\.currentTarget\), \[\{ label: tr\('무음 전송'\), icon: <BellOff size=\{18\} \/>, onSelect: \(\) => confirm\(true\) \}\]\) \}\}/)
  assert.match(box, /onClick=\{event => confirm\(silent \|\| event\.ctrlKey \|\| event\.metaKey\)\}/)
  assert.match(box, /close\(\); onPick\(at, chosen\)/)
})

test('a chat\'s scheduled text and an inquiry\'s go with the box\'s choice', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /async function sendLater\(kind: 'scheduled' \| 'online', scheduledAt: number \| null, silent = false\): Promise<void> \{/)
  assert.match(compose, /kind, text: note \? note\.words : raw, scheduledAt, silent, reply: binding \}/)
  assert.match(compose, /showScheduleBox\(\(at, silent\) => \{ void sendLater\('scheduled', at, silent\) \}, scheduleLabel\)/)
  const inquiry = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(inquiry, /showScheduleBox\(\(at, silent\) => \{ void sendLater\(at, silent\) \}\)/)
  assert.match(inquiry, /text: value, scheduledAt, \.\.\.\(silent \? \{ silent: true as const \} : \{\}\) \}/)
  const requestId = '6d3c1f0e-8a2b-4c5d-9e7f-1a2b3c4d5e6f', inquiryId = 'ch1_sub1', messageId = 'A1B2C3D4-E5F6-4A7B-8C9D-0E1F2A3B4C5D'
  const at = Date.now() + 3_600_000
  assert.equal(inquiryQueueFields(inquiryScheduleRequest({ requestId, inquiryId, messageId, text: '안녕하세요', scheduledAt: at, silent: true }), 'me1').isSilent?.booleanValue, true)
  assert.equal(inquiryQueueFields(inquiryScheduleRequest({ requestId, inquiryId, messageId, text: '안녕하세요', scheduledAt: at }), 'me1').isSilent?.booleanValue, false)
  assert.throws(() => inquiryScheduleRequest({ requestId, inquiryId, messageId, text: '안녕하세요', scheduledAt: at, silent: 'yes' }))
})
