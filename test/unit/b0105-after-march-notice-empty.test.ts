// Carried from the line after March (tests of 38f4b007a).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Decide-86c (review 12-16 14:2x): X6 · G7 · U1/U2 · gaps-87 S lines.

// X6 (gaps-79 X6; review (가)): an old (v1) secret chat's unread count never cleared on Desktop — it cannot open the chat, and a
// read sent from here would tell the other side «읽음» for messages no one saw. Now Desktop leaves such chats out of the app badge
// (Dock, taskbar, title, other accounts) and the folder tabs' counts; it never sends their read. The row keeps the server's count.

// U1 · U2 (contracts/desktop-local-read-overlay-draft.md; review 14:2x: «전부 읽음 → 0» first, 120 s, cleared once the server's
// read covers it): a read decided here waited for the server's recount before any number moved — offline, for ever. Telegram
// lowers its own count first (data_histories.cpp:338-339 · :538-541); iOS applies the read to its store first
// (MorseMessageSyncEngine.swift:1134 · AppState.swift:7875-7891). Now main keeps the reads it decided (LocalReads): a read
// through the newest message shows 0 everywhere the count is read — rows, tabs, badge, title — until the server's copy covers
// it, a newer message comes, or 120 s pass connected. A mark set here shows at once the same way. (Partial reads, V6/V7: next.)

// gaps-87 Y1: a quote of one's own message was titled «나»; Telegram and iOS title it with the account's own name
// (reply.cpp:581-585,607-611 · iOS MorseChatBubbleLayoutShared.swift:561-569 — «나» only while the name is not known).

// gaps-87 Y3: a quote of a poll said «투표» only; Telegram's reply names the poll by its question (reply.cpp:442-444 → the item's
// preview, «📊 question»), iOS quotes the question (MorseChatBubbleLayoutShared.swift:579). Now «투표 · question», as a file's quote.

// gaps-87 Y4: a story quote had no picture though the message carries one (replyStoryThumbData, read and dropped); Telegram's
// reply shows the story's preview (reply.cpp:405), iOS its JPEG while the story has not expired
// (MorseChatBubbleLayoutShared.swift:647-651). Now a valid base64 JPEG of at most 64 KB rides on the source, and the card shows it.

// gaps-87 E1: the whole list («전체») showed no spinner and no «대화 목록을 불러오지 못했습니다.» with its «다시 불러오기» while loading
// or failed — its notes row (always there, B503) kept «no rows» from ever being true; a folder of one's own showed them. tdesktop
// shows the loading and the failure in an empty list (dialogs_inner_widget.cpp:4999-5003 · :5032). Now a list holding nothing
// but the notes row counts as empty for that.

// gaps-87 E5: the official notice chat and a channel's discussion room said «아직 메시지가 없습니다.» when empty; iOS shows no empty
// notice there — the notice chat has nothing to start, a discussion room speaks for its channel (ChatRoomTopChromeViews.swift:146-153).

test('D86c-E5 no «아직 메시지가 없습니다.» in the notice chat or a discussion room', () => {
  assert.match(readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8'), /: historyReady && !entries\.length && !service && !dialog\.discussion \? tr\('아직 메시지가 없습니다\.'\) : ''/)
})
