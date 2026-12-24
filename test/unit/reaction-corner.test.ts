import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-4 #4 (review 11-28 13:0x 3): the chat's corner has only ↓, where tdesktop's corner buttons have one for unread
// reactions too, a press going to the reacted message (history_view_corner_buttons.cpp:335-342 reactionsClick ·
// :491-499). Morse keeps one unseen reaction a room (chats.unseenReactionByUid, model.ts unseenReaction) — so the button
// has no count — and the message's bubble on screen marks it seen as before (visible-read.ts).
test('a ♥ above ↓ while the room has an unseen reaction; a press goes to that message', () => {
  const history = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(history, /\{historyReady && dialog\?\.unseenReaction && <button className=\{`history-reaction\$\{away \|\| history\.newerAvailable \? ' raised' : ''\}`\} aria-label=\{tr\('새 반응으로 이동'\)\}/)
  assert.match(history, /onClick=\{\(\) => \{ void jumpToMessage\(dialog\.unseenReaction!\.messageId\) \}\}/)
  assert.match(history, /const jumpToMessage = async \(messageId: string\): Promise<void> => \{/)
  assert.match(readFileSync('src/renderer/src/styles/history.css', 'utf8'), /\.history-reaction \{/)
  const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')) as Record<string, string>
  const ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8')) as Record<string, string>
  assert.ok(en['새 반응으로 이동'] && ru['새 반응으로 이동'])
})
