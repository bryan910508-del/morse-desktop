import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-11 #13 (review 12-05 21:5x ③, «정함 — tdesktop 같음 · 서버 0») @42f8a36d4: each result of a chat's search shows the
// picture of the one who sent it, as a chat list row does (ListController::customRowPaint → Dialogs::Ui::RowPainter::Paint with
// a FakeRow, history_view_compose_search.cpp:152-168; in a chat's search the row's picture is item->displayFrom(),
// dialogs_layout.cpp:1279-1288). The picture follows the history's own rule: a channel's discussion room shows only what the
// room carries (roomOnly, history-widget.tsx «A channel's discussion room shows only what the room itself carries»); an inquiry's
// search shows none.
test('G11H-1 a chat search result carries who sent it', () => {
  assert.match(readFileSync('src/shared/search.ts', 'utf8'), /export interface SearchHit \{ id: string; position: MessagePosition; sender: string; senderId\?: string; kind: MessageKind;/)
  const search = readFileSync('src/main/accounts/message-search.ts', 'utf8')
  assert.match(search, /return \{ message, hit: \{ id: message\.id, position: message\.position, kind: message\.kind,\n\s*sender: this\.space\.sender\(message\), senderId: this\.space\.faces \? message\.senderId : undefined,/)
  assert.match(search, /faces: true, page: cursor => messagesQuery\(dialog, cursor\)/, 'a chat\'s search space carries faces')
})

test('G11H-2 the search panel draws the sender\'s picture by the history\'s rule; an inquiry\'s none', () => {
  const panel = readFileSync('src/renderer/src/history/chat-search.tsx', 'utf8')
  assert.match(panel, /const roomOnly = useDesktop\(state => Boolean\(dialogById\(state, chatId\)\?\.discussion\)\)/)
  assert.match(panel, /faces=\{\{ roomOnly \}\}/)
  assert.match(panel, /\{faces && <UserAvatar uid=\{hit\.senderId\} name=\{hit\.sender\} size=\{36\} roomOnly=\{faces\.roomOnly\} \/>\}/)
  assert.doesNotMatch(panel, /<SearchPanel room=\{`\$\{accountUid\}:\$\{inquiryId\}[^\n]*faces=/, 'an inquiry\'s search: no pictures')
  assert.match(readFileSync('src/renderer/src/styles/info.css', 'utf8'), /\.search-hit\.with-face \{ grid-template-columns: 36px minmax\(0, 1fr\); column-gap: 10px; align-items: center \}/)
})
