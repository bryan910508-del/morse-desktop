import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as theme from '../../src/shared/shown-theme'
import { windowBackgroundColor } from '../../src/main/window-look'

// P2 gaps-45 (night queue «스스로», reports/desktop/2026-12-15-p2-gaps-45.md): theme — S, no new words.
// T1: «시스템 설정 따르기» went to «다크» when the system turned dark, even after «블랙» was chosen; tdesktop's auto night mode
// switches to the night theme last chosen (core/application.cpp:564-574 → window/themes/window_theme.cpp:1255-1257).
test('G45-T1 following the system turns to the night theme last chosen, «블랙» too', () => {
  const shown = (theme as Record<string, unknown>).shownTheme as ((mode: string, nightTheme: string, systemDark: boolean) => string) | undefined
  assert.equal(typeof shown, 'function')
  assert.equal(shown!('system', 'black', true), 'black')
  assert.equal(shown!('system', 'dark', true), 'dark')
  assert.equal(shown!('system', 'black', false), 'light')
  assert.equal(shown!('black', 'black', false), 'black')
  assert.equal(shown!('dark', 'black', false), 'dark')
  assert.equal(shown!('light', 'black', true), 'light')
  assert.match(readFileSync('src/renderer/src/main.tsx', 'utf8'), /root\.dataset\.theme = shownTheme\(theme, nightTheme, systemDark\)/)
  assert.equal(windowBackgroundColor({ glass: false, theme: 'black', dark: true }), '#000000')
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /windowBackgroundColor\(\{ glass: glassNow\(\), theme: shownTheme\(settings\.preferences\.theme, settings\.preferences\.nightTheme, nativeTheme\.shouldUseDarkColors\), dark: nativeTheme\.shouldUseDarkColors \}\)/)
})
