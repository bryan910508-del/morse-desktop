import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-30 (review 12-14 03:0x ②, reports/desktop/2026-12-14-p2-gaps-30.md — 1-07, ★2 is 3월 다음 only): voice messages and several accounts as
// tdesktop has them — behaviour from file:line only, no code taken.

// ★1 tdesktop history_view_document.cpp:1676-1703 → history_view_file.cpp:86 (FormatPlayedText): a voice message in the
// player, playing or paused there, reads «played / full»; any other reads its full length.
test('G30-1 a voice message in the player reads the played part and the whole', async () => {
  const seek = await import('../../src/renderer/src/history/voice-seek') as { voiceBubbleTime?(inPlayer: boolean, played: number, length: number, format: (seconds: number) => string): string }
  assert.equal(typeof seek.voiceBubbleTime, 'function', 'voice-seek.ts voiceBubbleTime')
  const format = (seconds: number): string => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`
  assert.equal(seek.voiceBubbleTime!(true, 5.7, 12, format), '0:05 / 0:12')
  assert.equal(seek.voiceBubbleTime!(true, 0, 61, format), '0:00 / 1:01')
  assert.equal(seek.voiceBubbleTime!(false, 5.7, 12, format), '0:12', 'not in the player: the length only')
  const message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(message, /seconds !== undefined \? voiceBubbleTime\(seekable, (?:audio\.current|playing)\?\.currentTime \?\? 0, seconds, formatDuration\)/)
  assert.doesNotMatch(message, /seconds !== undefined \? formatDuration\(seconds\) : tr\('음성 메시지'\)/)
})

// ★3 tdesktop window_main_menu.cpp:216-264 (ToggleAccountsButton computeUnreadBadge) · :971-990
// (OtherAccountsUnreadStateCurrent): with the account list folded, its toggle carries the other accounts' unread total —
// none while the list is open or when all of them are muted.
test('G30-3 the menu\'s account toggle shows the other accounts\' unread while the list is folded', async () => {
  const badge = await import('../../src/shared/app-badge') as { otherAccountsMenuBadge?(states: readonly { active: boolean; unread: number; unreadMuted?: boolean }[], shown: boolean): string | null }
  assert.equal(typeof badge.otherAccountsMenuBadge, 'function', 'app-badge.ts otherAccountsMenuBadge')
  const me = { active: true, unread: 7 }
  assert.equal(badge.otherAccountsMenuBadge!([me, { active: false, unread: 3 }, { active: false, unread: 2, unreadMuted: true }], false), '5')
  assert.equal(badge.otherAccountsMenuBadge!([me, { active: false, unread: 3 }], true), null, 'the list is open')
  assert.equal(badge.otherAccountsMenuBadge!([me, { active: false, unread: 3, unreadMuted: true }], false), null, 'all muted')
  assert.equal(badge.otherAccountsMenuBadge!([me, { active: false, unread: 0 }], false), null, 'nothing unread')
  assert.equal(badge.otherAccountsMenuBadge!([me], false), null, 'one account')
  assert.equal(badge.otherAccountsMenuBadge!([me, { active: false, unread: 1500 }], false), '999+')
  const menu = readFileSync('src/renderer/src/window/main-menu.tsx', 'utf8')
  assert.match(menu, /const othersBadge = otherAccountsMenuBadge\(useDesktop\(snapshot => snapshot\?\.accountStates \?\? noAccountStates\), accounts\)/)
  assert.match(menu, /\{othersBadge && <span className="main-menu-accounts-badge" aria-label=\{tr\('읽지 않은 메시지 \{0\}개', \[othersBadge\]\)\}>\{othersBadge\}<\/span>\}/)
})
