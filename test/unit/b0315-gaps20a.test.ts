import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { preferencePatch } from '../../src/shared/validation'
import { defaultPreferences } from '../../src/shared/model'

// P2 gaps-20 ★1 · #2 (reports/desktop/2026-12-06-p2-gaps-20.md) @42f8a36d4: the main menu's night switch, with the theme following
// the system, turned that off without a word — tdesktop asks first (ToggleNightModeWithConfirmation, window/themes/window_theme.cpp
// :1513-1531, «You have enabled auto-night mode…» · «Disable»). And turned on again it gave «다크» even after «블랙» — tdesktop
// keeps the night theme apart from the day one (readThemeAfterSwitch, :1257).
test('G20A-1 with the theme following the system, the night switch asks before it stops following', () => {
  const menu = readFileSync('src/renderer/src/window/main-menu.tsx', 'utf8')
  assert.match(menu, /if \(theme === 'system' && !await confirmBox\(\{ title: tr\('야간 모드'\), text: tr\('지금은 시스템 설정을 따라 바뀌어요\. 이제부터 직접 바꿀까요\?'\), confirm: tr\('직접 바꾸기'\) \}\)\) return/)
  for (const locale of ['en', 'ru', 'ja']) assert.ok(JSON.parse(readFileSync(`src/shared/i18n/${locale}.json`, 'utf8'))['지금은 시스템 설정을 따라 바뀌어요. 이제부터 직접 바꿀까요?'], locale)
})

test('G20A-2 night on again is the night theme last chosen, «블랙» too', () => {
  const menu = readFileSync('src/renderer/src/window/main-menu.tsx', 'utf8'), settings = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(menu, /theme: value \? nightTheme : 'light'/)
  assert.match(settings, /onChange=\{\(\) => update\(mode === 'dark' \|\| mode === 'black' \? \{ theme: mode, nightTheme: mode \} : \{ theme: mode \}\)\}/)
  assert.equal(defaultPreferences.nightTheme, 'dark')
  assert.deepEqual(preferencePatch({ nightTheme: 'black' }), { nightTheme: 'black' })
  assert.throws(() => preferencePatch({ nightTheme: 'light' }))
})
