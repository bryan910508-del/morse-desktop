import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { notifyView, notifyViewPatch } from '../../src/shared/notify-view'
import { defaultPreferences } from '../../src/shared/model'
import { noticeText } from '../../src/main/messaging/notifications'
import { reactionNoticeText } from '../../src/main/messaging/reaction-notifications'
import type { ChatMessage } from '../../src/shared/model'
import type { FirestoreDocument } from '../../src/main/network/firestore-values'

// gaps-3 #4 (review 11-28 11:4x 1): a notification shows either everything or nothing, where tdesktop has three — the
// message's preview, the sender's name only, or nothing (Core::Settings::NotifyView ShowPreview · ShowName · ShowNothing;
// two boxes, settings_notifications.cpp:1085-1127: the preview checked checks the name, the name unchecked unchecks the
// preview). Manager::getNotificationOptions hides the name and photo past ShowName and the text past ShowPreview
// (window/notifications_manager.cpp:1094-1098). The five places a notification is written here go by the one choice:
// messages, reactions, inquiry rooms, approved joins and event reminders.

const prefs = (name: boolean, preview: boolean) => ({ ...defaultPreferences, showNotificationName: name, showNotificationPreview: preview })

test('three choices from two boxes, as tdesktop’s; the app lock hides everything', () => {
  assert.equal(notifyView(prefs(true, true)), 'preview')
  assert.equal(notifyView(prefs(true, false)), 'name')
  assert.equal(notifyView(prefs(false, false)), 'nothing')
  // A choice kept before the name box existed: the preview on shows the name too.
  assert.equal(notifyView(prefs(false, true)), 'preview')
  assert.equal(notifyView(prefs(true, true), true), 'nothing')
  assert.equal(notifyView(defaultPreferences), 'nothing')
  assert.deepEqual(notifyViewPatch('preview', true), { showNotificationPreview: true, showNotificationName: true })
  assert.deepEqual(notifyViewPatch('preview', false), { showNotificationPreview: false, showNotificationName: true }, '2-04 release review ⑥')
  assert.deepEqual(notifyViewPatch('name', false), { showNotificationName: false, showNotificationPreview: false })
  assert.deepEqual(notifyViewPatch('name', true), { showNotificationName: true })
})

const message = { id: 'm', kind: 'text', text: '비밀 내용', senderName: '민수', caption: '' } as unknown as ChatMessage
const doc = { name: 'x', fields: {} } as unknown as FirestoreDocument

test('a message and a reaction: the name only shows the chat’s name, never the words or who wrote them', () => {
  assert.deepEqual(noticeText(message, doc, '친구들', 'preview'), { title: '친구들', body: '민수: 비밀 내용' })
  assert.deepEqual(noticeText(message, doc, '친구들', 'name'), { title: '친구들', body: '새 메시지가 도착했습니다.' })
  assert.deepEqual(noticeText(message, doc, '친구들', 'nothing'), { title: 'Morse', body: '새 메시지가 도착했습니다.' })
  assert.equal(reactionNoticeText('친구들', '민수', '👍', '비밀 내용', 'preview').title, '친구들')
  assert.match(reactionNoticeText('친구들', '민수', '👍', '비밀 내용', 'preview').body, /비밀 내용/)
  assert.deepEqual(reactionNoticeText('친구들', '민수', '👍', '비밀 내용', 'name'), { title: '친구들', body: '새 반응' })
  assert.deepEqual(reactionNoticeText('친구들', '민수', '👍', '비밀 내용', 'nothing'), { title: 'Morse', body: '새 반응' })
})

test('inquiry rooms, approved joins and event reminders go by the same choice', () => {
  const inquiry = readFileSync('src/main/accounts/inquiry-notifications.ts', 'utf8')
  assert.match(inquiry, /const view = notifyView\(preferences, this\.host\.hidden\?\.\(\) === true\)/)
  assert.match(inquiry, /title: view !== 'nothing' \? clean\(room\.title \|\| tr\('1:1 문의'\), 80\) : 'Morse'/)
  assert.match(inquiry, /body: view === 'preview' \? clean\(room\.preview \|\| tr\('새 메시지가 도착했습니다\.'\), 240\) : tr\('새 메시지가 도착했습니다\.'\)/)
  const joins = readFileSync('src/main/accounts/channel-join-approvals.ts', 'utf8')
  assert.match(joins, /const view = notifyView\(this\.host\.preferences\(\), this\.host\.hidden\?\.\(\) === true\)/)
  assert.match(joins, /title: view === 'nothing' \? 'Morse' : name \|\| tr\('채널'\)/)
  assert.match(joins, /body: view !== 'preview' \|\| !name \? tr\('가입 요청이 승인되었어요\.'\)/)
  const reminders = readFileSync('src/main/accounts/event-reminders.ts', 'utf8')
  assert.match(reminders, /const view = this\.host\.view \? this\.host\.view\(\) : hidden \? 'nothing' : 'preview'/)
  assert.match(reminders, /title: view === 'preview' \? tr\('일정 알림'\) : view === 'name' \? this\.host\.chatTitle\?\.\(reminder\.chatId\) \|\| tr\('일정 알림'\) : 'Morse'/)
  const messages = readFileSync('src/main/messaging/notifications.ts', 'utf8')
  assert.match(messages, /const view = notifyView\(this\.host\.preferences\(\), this\.host\.hidden\?\.\(\) === true\)/)
  const reactions = readFileSync('src/main/messaging/reaction-notifications.ts', 'utf8')
  assert.match(reactions, /settings\.showSender \? notifyView\(this\.host\.preferences\(\), this\.host\.hidden\?\.\(\) === true\) : 'nothing'/)
})

test('settings: «보낸 사람 이름» and «메시지 미리보기», the second needing the first', () => {
  const box = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(box, /<Toggle label=\{tr\('보낸 사람 이름'\)\} detail=\{tr\('알림에 대화 이름을 표시합니다'\)\} checked=\{notifyView\(preferences\) !== 'nothing'\}/)
  assert.match(box, /onChange=\{value => update\(notifyViewPatch\('name', value\)\)\}/)
  assert.match(box, /onChange=\{value => update\(notifyViewPatch\('preview', value\)\)\}/)
  assert.equal(defaultPreferences.showNotificationName, false)
  assert.match(readFileSync('src/shared/validation.ts', 'utf8'), /'showNotificationPreview', 'showNotificationName'/)
  const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')) as Record<string, string>
  const ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8')) as Record<string, string>
  for (const text of ['보낸 사람 이름', '알림에 대화 이름을 표시합니다', '알림에 메시지 내용을 표시합니다']) { assert.ok(en[text], text); assert.ok(ru[text], text) }
})
