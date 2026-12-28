import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { markAllReadConfirmOver, markAllReadPlan } from '../../src/shared/mark-all-read'

// gaps-3 #8 (review 11-28 11:5x 2): the archive row and a folder tab have no «mark all as read», where tdesktop's archive menu
// (Filler::fillArchiveActions, window/window_peer_menu.cpp:2079-2083) and the folder strip's tab menu — a folder's
// (ui/widgets/chat_filters_tabs_strip.cpp:90) and «All chats» (:106) — add MarkAsReadMenu::AddChatListAction
// (menu/menu_mark_as_read.cpp:199-232): shown only while the list has something unread (a count or a mark), asking first past
// 1,000 unread messages (kMaxUnreadWithoutConfirmation :35), then reading every chat of the list, muted ones included
// (MarkAsReadChatList :116-128, MarkAsReadMuted::Include).

test('what is read: every chat with a count or a mark, muted or not; nothing to read means no item; past 1,000 it asks', () => {
  assert.equal(markAllReadConfirmOver, 1000)
  const plan = markAllReadPlan([{ id: 'a', unread: 3, marked: false }, { id: 'b', unread: 0, marked: true }, { id: 'c', unread: 0, marked: false }])
  assert.deepEqual(plan, { ids: ['a', 'b'], messages: 3, confirm: false })
  assert.deepEqual(markAllReadPlan([{ id: 'c', unread: 0, marked: false }]), { ids: [], messages: 0, confirm: false })
  assert.equal(markAllReadPlan([{ id: 'a', unread: 1000, marked: false }]).confirm, false)
  assert.equal(markAllReadPlan([{ id: 'a', unread: 600, marked: false }, { id: 'b', unread: 401, marked: false }]).confirm, true)
  // A secret chat's reads are not this window's to send (the row's «읽음으로 표시» is off there too).
  assert.deepEqual(markAllReadPlan([{ id: 's', unread: 4, marked: false, secret: true }]).ids, [])
})

test('the archive row and the folder tabs carry it; the chats go one at a time and stop at the first refusal', () => {
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(widget, /function markAllReadEntry\(kind: 'archive' \| 'folder' \| 'all', dialogs: DialogSummary\[\], inquiries: InquiryRow\[\]\): MenuEntry/)
  assert.match(widget, /markAllReadEntry\('archive', listed\.filter\(dialog => dialog\.archived \|\| putAway\(dialog\)\), inquiryRows\.filter\(row => rowState\(row\.id\)\.archived\)\)/)
  assert.match(widget, /item \? markAllReadEntry\('folder', foldered\.filter\(dialog => folderContains\(dialog, item, \{ uid: accountUid, contacts: contactSet \}, shownUnreadCount\(accountUid, dialog\)\)\), \[\]\)/)
  assert.match(widget, /: tab \? markAllReadEntry\(tab === 'all' \? 'all' : 'folder', tabChats\(tab\)\.filter\(dialog => !dialog\.archived && inFolder\(accountUid, dialog, tab\)\)/)
  const overrides = readFileSync('src/renderer/src/dialogs/dialog-overrides.ts', 'utf8')
  assert.match(overrides, /export async function markAllRead\(accountUid: string, dialogs: DialogSummary\[\]\): Promise<boolean> \{/)
  assert.match(overrides, /for \(const dialog of dialogs\) \{/)
  const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')) as Record<string, string>
  const ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8')) as Record<string, string>
  for (const text of ['모두 읽음으로 표시', '이 폴더의 모든 대화를 읽음으로 표시할까요?', '보관함의 모든 대화를 읽음으로 표시할까요?', '모든 대화를 읽음으로 표시할까요?']) { assert.ok(en[text], text); assert.ok(ru[text], text) }
})
