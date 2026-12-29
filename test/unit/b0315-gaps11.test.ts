import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-11 (reports/desktop/2026-12-05-p2-gaps-11.md, «정함(권장)») @42f8a36d4:
// #1 «투표 취소» in the message menu of a poll voted in — not a quiz, revote allowed, not closed (history_view_context_menu.cpp
//    :2397-2403 sendVotes(itemId, {})); the server already takes an empty vote as a retraction (attachment-api.ts).
// #6 «파일 이름 복사» for a document, not under copy protection (context_menu.cpp:2697-2721 AddCopyFilename).
// #12 the in-chat search bar has the calendar — jump to a date (history_view_compose_search.cpp:701 · :1054-1061).
test('G11-1 a vote is retracted from the message menu', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /message\.poll && message\.poll\.mine\?\.length && !message\.poll\.quiz && message\.poll\.canRevote && !message\.poll\.closed && !message\.alone\s*\? \{ label: tr\('투표 취소'\), icon: <Undo2 size=\{18\} \/>, onSelect: \(\) => \{ void votePoll\(accountUid, message, \[\]\) \} \} : null/)
})

test('G11-2 a document\'s name is copied from its menu', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /savable\?\.kind === 'file' && (?:!downloading && )?!copyProtected \? \{ label: tr\('파일 이름 복사'\), icon: <Copy size=\{18\} \/>, onSelect: \(\) => controller\.toast\(copyText\(savable\.name\) \? tr\('파일 이름을 복사했습니다\.'\) : tr\('복사하지 못했습니다\.'\)\) \} : null/)
})

test('G11-3 the search bar jumps to a date', () => {
  const search = readFileSync('src/renderer/src/history/chat-search.tsx', 'utf8')
  // The bar is SearchPanel's, shared with an inquiry room's search, which has no calendar: the chat passes its own.
  assert.match(search, /\{dateJump && <button className="icon-button small" aria-label=\{tr\('날짜로 이동'\)\} title=\{tr\('날짜로 이동'\)\} onClick=\{\(\) => \{ fold\(\); dateJump\(\) \}\}><CalendarDays size=\{18\} \/><\/button>\}/)
  assert.match(search, /dateJump=\{\(\) => showDateJumpBox\(accountUid, chatId, topDate\(accountUid, chatId\) \?\? Date\.now\(\)\)\}/)
  for (const file of ['en', 'ru', 'ja']) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, unknown>
    for (const key of ['투표 취소', '파일 이름 복사', '파일 이름을 복사했습니다.']) assert.ok(table[key], `${file}: ${key}`)
  }
})
