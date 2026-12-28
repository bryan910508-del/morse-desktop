import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-13 ★9 (reports/desktop/2026-12-06-p2-gaps-13.md, overnight «더») @42f8a36d4: a group bubble's name carries the owner's badge
// on its right (HistoryView::Message::refreshRightBadge, history_view_message.cpp:1087 · :1138-1154) — the info panel already shows
// «방장» (info-panel.tsx member-badge; owner = createdBy, participants.ts). Not in a channel's discussion room (roomOnly).
test('G13C-1 the group owner\'s name in a bubble carries «방장»', () => {
  const message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(message, /export interface MessageLayout \{ date: boolean; unread: boolean; top: boolean; bottom: boolean; name: boolean; photo: boolean; gutter: boolean; roomOnly: boolean; owner\?: boolean(?:; direct\?: boolean)? \}/)
  assert.match(message, /layout\.owner \? <div className="bubble-name-row">\{nameLine\}<span className="bubble-name-badge">\{tr\('방장'\)\}<\/span><\/div> : nameLine/)
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /owner: group && !roomOnly && incoming && Boolean\(owner\) && sender\(entry\) === owner/)
  assert.match(readFileSync('src/renderer/src/styles/history.css', 'utf8'), /\.bubble-name-badge \{ margin-left: auto; flex: none;/)
})
