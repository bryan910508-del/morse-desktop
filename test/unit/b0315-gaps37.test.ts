import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-37 (reports/desktop/2026-12-14-p2-gaps-37.md) @ tdesktop 7.2.8.

// #7: a message pinned in an inquiry room had no pin at its time, as it has in a chat (history-widget's MessageView pinned).
// tdesktop's BottomInfo draws the pin for a pinned message wherever it is shown (history_view_bottom_info.cpp:676-678 · :328-337).
test('G37-7 an inquiry room\'s pinned message carries the pin at its time, as a chat\'s does', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /<MessageView accountUid=\{accountUid\} chatId=\{inquiryId\} message=\{message\} own=\{item\.own\} layout=\{layout\} pinned=\{pinnedIds\.includes\(item\.id\)\}/)
})

// #6: a message of emoji only drew its time and checks bare on the chat's background — hard to read on a picture theme.
// tdesktop draws an unwrapped medium's info on a dark rounded background (media_unwrapped.cpp:276-283 InfoDisplayType::Background),
// as Morse already does for a round video and a medium (info-over).
test('G37-6 an emoji-only message\'s time and checks sit on the dark rounded background', () => {
  const css = readFileSync('src/renderer/src/styles/history.css', 'utf8')
  assert.match(css, /\.bubble\.emoji-only \.bubble-meta, \.history-message\.own \.bubble\.emoji-only \.bubble-meta \{ right: 4px; bottom: 2px; padding: 3px 7px; border-radius: 10px; background: rgb\(0 0 0 \/ \.45\); color: #fff \}/)
})
