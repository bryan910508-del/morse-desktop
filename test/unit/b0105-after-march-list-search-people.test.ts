// Carried from the line after March (tests of 84171a0a).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-68 S1-S3 · S5 (the chat list's search, tdesktop dialogs_widget.cpp · dialogs_inner_widget.cpp):
// S1 a person with no chat row is drawn with their photo, as every row (the same paintRow, dialogs_inner_widget.cpp:1479-1494 ·
//    :4379), not letters; S2 Enter opens whatever the first row is, an inquiry room too (submit → chooseRow, dialogs_widget.cpp
//    :3047-3062); S3 a chat chosen from a search goes to the recent list however it is opened — a new chat's row or a person's
//    press too (chosenRow → recentPeers().bump, :986-990); S5 the archive's search finds the people with no row too (:4372-4379).
test('G68-S1-S3 · S5 the list search: photos on people rows, Enter on any first row, the recent list from any open, people in the archive search', () => {
  const list = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(list, /<UserAvatar uid=\{row\.person\.uid\} name=\{row\.person\.title \|\| '\?'\} size=\{46\} \/>/)
  assert.match(list, /else if \(row\.kind === 'person'\) void openPerson\(row\.person\); else if \(row\.kind === 'inquiry'\) controller\.openInquiryRoom\(row\.inquiry\.channelId, row\.inquiry\.inquiryId\) \}/)
  assert.match(list, /onClick=\{\(\) => \{ if \(query\) bumpRecentSearch\(accountUid, row\.pending\.chatId\); controller\.openChat\(row\.pending\.chatId\) \}\}/)
  assert.match(list, /const chatId = await window\.morse\.openUnlistedDirect\(accountUid, person\.chatId\)\n(?:\s*\/\/[^\n]*\n)?\s+if \(query\) bumpRecentSearch\(accountUid, chatId\)\n\s+controller\.openChat\(chatId\)/)
  assert.match(list, /\} else if \(needle\) for \(const item of pending\) if \(matches\(item\.displayName\)\)/)
  assert.match(list, /if \(needle && !inCustom\) \{\n\s+for \(const dialog of listed\)/)
})
