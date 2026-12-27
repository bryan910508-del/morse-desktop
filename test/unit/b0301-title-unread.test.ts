import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { DesktopShell } from '../../src/main/platform/desktop-shell'
import { defaultPreferences, type DialogSummary, type Preferences } from '../../src/shared/model'
import { preferencePatch } from '../../src/shared/validation'

// tdesktop settings gaps D17 (reports/desktop/2026-12-02-tdesktop-settings-gaps.md; review 12-02 22:5x ⑥): tdesktop lets
// the window title leave out the chat name, the account name and the total unread count (settings_advanced.cpp:323 ·
// :342 · :361). Morse's title never carries a name (desktop-shell.ts countTitle — «Morse (n)»), so the one choice that
// applies is the count: on by default as before; off, the title is «Morse» while the badge keeps its number.
const dialog = (unreadCount: number) => ({ id: 'c', kind: 'direct', unreadCount, markedUnread: false, muted: false, archived: false, service: false, participantUids: ['me', 'p'] } as unknown as DialogSummary)
const prefs = { showUnreadBadge: true, badgeMode: 'messages' } as Preferences
function shell() {
  const titles: string[] = []
  const desktop = new DesktopShell(() => {}, () => {}, () => ({ setOverlayIcon: () => {}, scaleFactor: () => 1, setTitle: (title: string) => titles.push(title) }), () => {}, 'linux', () => 0)
  return { desktop, titles }
}

test('T-1 on by default; a stored choice is taken', () => {
  assert.equal(defaultPreferences.titleUnreadCount, true)
  assert.deepEqual(preferencePatch({ titleUnreadCount: false }), { titleUnreadCount: false })
  assert.throws(() => preferencePatch({ titleUnreadCount: 'no' }))
})

test('T-2 off: «Morse» whatever the count; on again: the count is back; a choice never stored counts as on', () => {
  const { desktop, titles } = shell()
  desktop.update({ ...prefs, titleUnreadCount: false } as Preferences, [{ uid: 'me', dialogs: [dialog(4)] }], true)
  assert.equal(titles.at(-1), 'Morse')
  desktop.update({ ...prefs, titleUnreadCount: true } as Preferences, [{ uid: 'me', dialogs: [dialog(4)] }], true)
  assert.equal(titles.at(-1), 'Morse (4)')
  const other = shell()
  other.desktop.update(prefs, [{ uid: 'me', dialogs: [dialog(3)] }], true)
  assert.equal(other.titles.at(-1), 'Morse (3)')
})

test('T-3 wired: the row under the badge', () => {
  const page = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(page, /<Toggle label=\{tr\('창 제목에 안 읽은 수 표시'\)\} checked=\{preferences\.titleUnreadCount\} onChange=\{value => update\(\{ titleUnreadCount: value \}\)\} \/>/)
})
