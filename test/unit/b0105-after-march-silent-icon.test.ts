// Carried from the line after March (tests of 8def7c647).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-66 I1 (reports/desktop/2026-12-15-p2-gaps-66.md): a member search with no match left the list blank. tdesktop's
// members list says there is nothing (edit_participants_box.cpp:1512, the controller info_profile_members_controllers.cpp:543 uses).

// P2 gaps-66 S2: with words in the list's search field and a side panel open, Esc closed the panel, not the search. tdesktop's
// Escape in the search field cancels the search first (dialogs_widget.cpp:4769-4770 → :3013-3014).

// P2 gaps-66 S3: a search of several words had to meet them in their order — «Kim Bryan» did not find «Bryan Kim». tdesktop finds
// each word on its own, in any order (dialogs_indexed_list.cpp:259-270); Morse's member search already does (member-search.ts).
// A word is still found anywhere inside a name (gaps-10 kept that on purpose).

// P2 gaps-66 I2: Esc closed the side panel whole, from «공유된 미디어» or a person opened from a member too; its back button and a
// swipe go one step. tdesktop's Escape goes back through the panel's stack first (info_wrap_widget.cpp:1087-1091 · :1097-1106).

// P2 gaps-66 M1: «알림 끄기» had the same bell whatever the chat's sound. tdesktop's item shows the silent icon when the chat's own
// sound is off (window_peer_menu.cpp:272-274 menuIconSilent).

test('G66-M1 «알림 끄기» shows the silent icon for a chat whose sound is off', () => {
  const menu = readFileSync('src/renderer/src/dialogs/chat-flag-menu.tsx', 'utf8')
  assert.match(menu, /icon: dialog\.muted \? <Bell size=\{18\} \/> : dialog\.soundOff \? <VolumeX size=\{18\} \/> : <BellOff size=\{18\} \/>/)
})
