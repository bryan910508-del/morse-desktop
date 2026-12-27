import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as reach from '../../src/renderer/src/dialogs/list-reach'

// P2 gaps-8 next three (reports/desktop/2026-12-05-p2-gaps-8.md #9 · #10 · #14, «정함(권장)») @42f8a36d4:
// #9 a folder tab's unread count is in the accent colour, grey only when every unread chat in it is muted — not by which tab
//    is chosen (chat_filters_tabs_strip.cpp:232-251, isMuted = includeMuted && count == muted).
// #10 the wheel moves a long tab bar sideways, and the chosen tab is brought into view (:336-363 setCustomWheelProcess ·
//    scrollToIndex).
// #14 another account's unread shows on the ☰ button, grey when all of it is muted (dialogs_widget.cpp:1694-1703).
const mod = reach as unknown as Record<string, unknown>

test('G8C-1 a tab count is grey only when all its unread chats are muted', () => {
  const muted = mod.tabCountMuted as ((count: number, mutedCount: number) => boolean) | undefined
  assert.equal(typeof muted, 'function', 'list-reach.ts tabCountMuted')
  assert.equal(muted!(3, 3), true); assert.equal(muted!(3, 2), false); assert.equal(muted!(0, 0), false)
})

test('G8C-2 other accounts\' unread: none, unread, or all muted', () => {
  const others = mod.otherAccountsUnread as ((states: { active: boolean; unread: number; unreadMuted?: boolean }[]) => 'none' | 'unread' | 'muted') | undefined
  assert.equal(typeof others, 'function', 'list-reach.ts otherAccountsUnread')
  assert.equal(others!([{ active: true, unread: 5 }]), 'none', 'the open account is not «other»')
  assert.equal(others!([{ active: true, unread: 0 }, { active: false, unread: 2, unreadMuted: false }]), 'unread')
  assert.equal(others!([{ active: false, unread: 2, unreadMuted: true }, { active: false, unread: 0 }]), 'muted')
  assert.equal(others!([{ active: false, unread: 2, unreadMuted: true }, { active: false, unread: 1, unreadMuted: false }]), 'unread')
})

test('G8C-3 the list takes them: tab counts, the tab bar wheel and the chosen tab in view, the ☰ mark', () => {
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(widget, /className=\{`count\$\{tabCountMuted\(/)
  assert.match(widget, /onWheel=\{event => \{ if \(event\.deltaX \|\| !event\.deltaY\) return; event\.currentTarget\.scrollLeft \+= event\.deltaY \}\}/)
  assert.match(widget, /querySelector<HTMLElement>\('\.dialogs-folder\[aria-selected="true"\]'\)\?\.scrollIntoView\(\{ inline: 'center', block: 'nearest' \}\)/)
  assert.match(widget, /\{othersUnread !== 'none' && <i className=\{`dialogs-menu-unread\$\{othersUnread === 'muted' \? ' muted' : ''\}`\} aria-label=\{tr\('다른 계정에 읽지 않은 메시지'\)\} \/>\}/)
  const css = readFileSync('src/renderer/src/styles/dialogs.css', 'utf8')
  assert.match(css, /\.dialogs-folder \.count \{[^}]*background: var\(--accent\)/)
  assert.match(css, /\.dialogs-folder \.count\.muted \{[^}]*background: var\(--text-disabled\)/)
  for (const file of ['en', 'ru', 'ja']) assert.ok((JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, unknown>)['다른 계정에 읽지 않은 메시지'], file)
})
