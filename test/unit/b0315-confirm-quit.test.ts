import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as shortcuts from '../../src/shared/shortcuts'
import { defaultPreferences } from '../../src/shared/model'
import { preferencePatch } from '../../src/shared/validation'

// D19 (#174, review 12-04 16:5x ②): tdesktop asks before a ⌘Q pressed on the keyboard quits on macOS, on by default
// (core/core_settings.h:1177 · platform/mac/specific_mac.mm:459-469 PreventsQuit · settings/sections/settings_advanced.cpp:
// 571-588), with Chromium's panel (lib_base base/platform/mac/base_confirm_quit.mm @de35c7ab): «Hold ⌘Q to Quit»; held
// past kShowDuration − kTimeDeltaFuzzFactor (1500 − 1000 ms, :18-30 · :285-291) it quits when the key comes up, let go
// sooner it goes back; pressed again within kTimeDeltaFuzzFactor of the last try it quits, after the key is up (:241-259).
type Step = 'quit' | 'show' | 'hide' | null
type Confirm = { press(now: number, repeat: boolean, enabled: boolean, sees: boolean): Step; release(now: number): Step; cancel(): Step }
const s = shortcuts as unknown as Record<string, unknown>
const make = (): Confirm => {
  assert.equal(typeof s.ConfirmQuit, 'function', 'ConfirmQuit')
  return new (s.ConfirmQuit as new () => Confirm)()
}
const key = (over: Record<string, unknown> = {}) => ({ key: 'q', code: 'KeyQ', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, ...over })

test('CQ-1 on by default, kept as a boolean', () => {
  assert.equal((defaultPreferences as unknown as Record<string, unknown>).macWarnBeforeQuit, true)
  assert.deepEqual(preferencePatch({ macWarnBeforeQuit: false }), { macWarnBeforeQuit: false })
  assert.throws(() => preferencePatch({ macWarnBeforeQuit: 'no' }))
})

test('CQ-2 held: a press shows the panel; let go before half a second it goes back, after it quits', () => {
  const short = make()
  assert.equal(short.press(10_000, false, true, true), 'show')
  assert.equal(short.press(10_030, true, true, true), null, "the key's own repeats change nothing")
  assert.equal(short.release(10_400), 'hide')
  const held = make()
  assert.equal(held.press(20_000, false, true, true), 'show')
  assert.equal(held.release(20_500), 'quit')
  assert.deepEqual([s.quitHoldMs, s.quitAgainMs, s.quitPanelMs], [500, 1000, 1500])
})

test('CQ-3 twice within a second quits — when the key comes up if Morse sees it, at once if it cannot', () => {
  const seen = make()
  assert.equal(seen.press(30_000, false, true, true), 'show')
  assert.equal(seen.release(30_100), 'hide')
  assert.equal(seen.press(30_900, false, true, true), 'hide', 'the panel goes; the quit waits for the key to come up')
  assert.equal(seen.release(30_950), 'quit')
  const menu = make()
  assert.equal(menu.press(40_000, false, true, false), 'show')
  assert.equal(menu.release(40_100), null, 'nothing is told on this path')
  assert.equal(menu.press(40_800, false, true, false), 'quit')
  const late = make()
  late.press(50_000, false, true, true); late.release(50_100)
  assert.equal(late.press(51_000, false, true, true), 'show', 'a second later it starts again')
})

test('CQ-4 turned off it quits at once; a window that lost focus quits nothing', () => {
  assert.equal(make().press(1, false, false, true), 'quit')
  const away = make()
  away.press(60_000, false, true, true)
  assert.equal(away.cancel(), 'hide')
  assert.equal(away.release(60_700), null)
})

test('CQ-5 the quit key is ⌘Q alone, by its place too', () => {
  const quitKey = s.quitKey as ((input: unknown) => boolean) | undefined
  assert.equal(typeof quitKey, 'function')
  assert.equal(quitKey!(key()), true)
  assert.equal(quitKey!(key({ key: 'ㅂ' })), true, 'a Hangul input source keeps it')
  for (const other of [{ metaKey: false }, { shiftKey: true }, { altKey: true }, { ctrlKey: true }, { code: 'KeyW', key: 'w' }, { isComposing: true }])
    assert.equal(quitKey!(key(other)), false, JSON.stringify(other))
})

test('CQ-6 main asks on macOS — the window keys, the menu key — and the setting row', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /if \(process\.platform === 'darwin' && quitKey\(normalized\)\) \{/)
  assert.match(main, /quitKeyPressed\(input\.isAutoRepeat, true\)/)
  assert.match(main, /quitStep\(confirmQuit\.release\(Date\.now\(\)\), true\)/)
  assert.match(main, /window\.on\('blur', \(\) => \{[^\n]*quitStep\(confirmQuit\.cancel\(\), true\)/)
  assert.match(main, /accelerator: 'Command\+Q', click: \(_item, _window, event\) => \{ if \(event\.triggeredByAccelerator\) quitKeyPressed\(false, false\); else app\.quit\(\) \}/)
  assert.doesNotMatch(main, /\{ type: 'separator' \}, \{ role: 'quit' \}/, 'the macOS menu no longer quits on the key itself')
  assert.ok(existsSync('src/main/platform/quit-panel.ts'), 'the panel')
  const panel = readFileSync('src/main/platform/quit-panel.ts', 'utf8')
  for (const part of [/focusable: false/, /javascript: false/, /\.showInactive\(\)/, /setIgnoreMouseEvents\(true\)/]) assert.match(panel, part)
  const page = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(page, /desktop\.value\?\.platform === 'macOS' && <Toggle label=\{tr\('⌘Q로 종료하기 전에 경고 보이기'\)\} checked=\{preferences\.macWarnBeforeQuit\}/)
  for (const file of ['src/shared/i18n/en.json', 'src/shared/i18n/ru.json']) {
    const words = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>
    for (const text of ['⌘Q로 종료하기 전에 경고 보이기', '종료하려면 ⌘Q를 길게 누르거나 한 번 더 누르세요']) assert.ok(words[text], `${file}: ${text}`)
  }
})

test('CQ-7 Windows keeps Ctrl+Q as it was (guard)', () => {
  assert.equal(shortcuts.windowShortcutFor({ key: 'q', code: 'KeyQ', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, isComposing: false }, 'Windows'), 'quit')
  assert.equal(shortcuts.windowShortcutFor(key(), 'macOS'), null)
})
