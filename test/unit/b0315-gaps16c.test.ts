import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as badge from '../../src/shared/app-badge'

// P2 gaps-16 ★4 (reports/desktop/2026-12-06-p2-gaps-16.md, overnight) @42f8a36d4: in one column the header's back button carries the
// account's unread badge without the chat open (TopBarWidget::refreshUnreadBadge · updateUnreadBadge, top_bar_widget.cpp:1800-1841 —
// unreadBadgeIgnoreOne / unreadBadgeMutedIgnoreOne), grey when all of it is muted, «..NN» past 999. The count is the Dock's
// (accountBadgeState).
test('G16C-1 the text: the count, «..NN» past 999, nothing at 0', () => {
  const text = (badge as unknown as Record<string, unknown>).backBadgeText as ((count: number) => string) | undefined
  assert.equal(typeof text, 'function', 'app-badge.ts backBadgeText')
  assert.equal(text!(0), ''); assert.equal(text!(7), '7'); assert.equal(text!(999), '999')
  assert.equal(text!(1000), '..00'); assert.equal(text!(1234), '..34'); assert.equal(text!(100007), '..07')
})

test('G16C-2 one column: the back button carries the badge without this chat, grey when all muted', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /const backBadge = useDesktop\(snapshot => oneColumn && snapshot \? accountBadgeState\(accountUid, countedDialogs\(snapshot\.dialogs, accountUid, id => inquiryRowState\(accountUid, id\)\.archived\)\.filter\(item => item\.id !== chatId\),/)
  assert.match(widget, /\{backBadge && backBadge\.count > 0 && <span className=\{`back-badge\$\{backBadge\.muted \? ' muted' : ''\}`\} aria-label=\{tr\('읽지 않은 메시지 \{0\}개', \[backBadge\.count\]\)\}>\{backBadgeText\(backBadge\.count\)\}<\/span>\}/)
  assert.match(readFileSync('src/renderer/src/styles/window.css', 'utf8'), /\.back-badge \{/)
})
