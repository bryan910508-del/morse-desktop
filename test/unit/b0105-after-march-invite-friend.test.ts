// Carried from the line after March (tests of 78ba17cb0).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as folders from '../../src/shared/chat-folders'

// P2 gaps-44 (night queue «스스로», reports/desktop/2026-12-15-p2-gaps-44.md): chat folders · add contact — S, no new words.
const folderBoxes = (): string => readFileSync('src/renderer/src/boxes/chat-folder-boxes.tsx', 'utf8')
const contactsBox = (): string => readFileSync('src/renderer/src/boxes/contacts-box.tsx', 'utf8')

// F1: a click outside closed the folder box and its chat picker, losing the edit; tdesktop's are not closed that way
// (boxes/filters/edit_filter_box.cpp:572 · :163 setCloseByOutsideClick(false)).

// F4: a new folder's button said «저장»; tdesktop's says Create while creating (edit_filter_box.cpp:1134-1137).

// F3: a new folder's name stays empty until typed; tdesktop names it by its one chosen type until a name is typed
// (edit_filter_box.cpp:461-481 DefaultTitle · :696-700 custom once typed · :708-718; ui/filter_icons.cpp:303-334).

// C1: Enter always found again; tdesktop's Enter does the box's action (add_contact_box.cpp:408-420 submit → save).
// C2: someone already a contact needed one more press; tdesktop opens their chat and closes (:482-490).

// Review 04:0x: F2 · F6 · N1 · N2 and the two lines, in tdesktop's shape.
const settingsBox = (): string => readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
const shell = (): string => readFileSync('src/main/platform/desktop-shell.ts', 'utf8')
const dialogsWidget = (): string => readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
const tables = (): Record<string, string>[] => ['en', 'ru', 'ja'].map(language => JSON.parse(readFileSync(`src/shared/i18n/${language}.json`, 'utf8')) as Record<string, string>)

// F2: the chosen chats were only «{0}개»; tdesktop lists them in the box, each with its ✕ (edit_filter_box.cpp:749-792 ·
// edit_filter_chats_preview.cpp:54-125 · :189-203); with its line under each list (:765 · :792 lng_filters_include_about / _exclude_about).

// F6: 🗑 in the folder list asked each time and deleted at once; tdesktop marks the row removed with «Undo» and asks nothing
// (settings_folders.cpp:183-184 · :398-436 · :466-480), the removal sent when the section closes (review 04:0x: other devices
// learn of it after the undo window).

// N1: «배지 표시» off hid the count's own settings and zeroed the window title; tdesktop keeps them shown and the title its own
// (settings_notifications.cpp:1338-1362 · settings_advanced.cpp:361-366).

// N2: folder tabs always counted muted chats; tdesktop has «Include muted chats in folder counters», on by default
// (settings_notifications.cpp:1346-1353 · chat_filters_tabs_strip.cpp:235-247 · core_settings.h:1104).

// Review 04:0x (a later line): an id nobody has gets an invite, as tdesktop's not-joined state offers one
// (add_contact_box.cpp:355-370 lng_contact_not_joined); Morse's way to invite is its «친구 초대» box (invite-box.tsx:72).

test('G44-C3 an id nobody has offers «친구 초대»', () => {
  assert.match(readFileSync('src/shared/contacts.ts', 'utf8'), /  missing\?: true\n/)
  assert.match(readFileSync('src/main/accounts/contact-discovery.ts', 'utf8'), /if \(!result\) this\.value\.missing = true/)
  assert.match(contactsBox(), /\{search\?\.status === 'empty' && search\.missing && <button type="button" className="button secondary" onClick=\{\(\) => \{ close\(\); showInviteBox\(accountUid\) \}\}><Link2 size=\{16\} \/>\{tr\('친구 초대'\)\}<\/button>\}/)
})
