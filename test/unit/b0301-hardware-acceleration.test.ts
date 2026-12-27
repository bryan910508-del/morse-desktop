import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { hardwareAccelerationOff } from '../../src/shared/hardware-acceleration'
import { defaultPreferences } from '../../src/shared/model'
import { preferencePatch } from '../../src/shared/validation'

// Review 12-02 18:0x ① (backlog #174, settings gaps D20): a switch for the graphics card's help, for a screen that draws
// wrong. tdesktop keeps its graphics choices under Advanced (settings/sections/settings_advanced.cpp:920 hardware-accelerated
// video; the OpenGL/ANGLE choices :821 · :872 take effect after a restart, asked for at :888-893 «Restart now»). Electron
// turns the GPU off only before the app is ready (app.disableHardwareAcceleration), so the saved choice is read where the
// language is — boot.ts, before the app's modules load — and a change asks for a restart.

test('H-1 off only when the saved file says false; anything else leaves the GPU on', () => {
  assert.equal(hardwareAccelerationOff({ version: 1, preferences: { hardwareAcceleration: false } }), true)
  assert.equal(hardwareAccelerationOff({ version: 1, preferences: { hardwareAcceleration: true } }), false)
  for (const saved of [null, 'x', {}, { preferences: 'x' }, { preferences: {} }, { preferences: { hardwareAcceleration: 0 } }]) assert.equal(hardwareAccelerationOff(saved), false)
})

test('H-2 on by default, a switch in the preferences', () => {
  assert.equal(defaultPreferences.hardwareAcceleration, true)
  assert.equal(preferencePatch({ hardwareAcceleration: false }).hardwareAcceleration, false)
  assert.throws(() => preferencePatch({ hardwareAcceleration: 'no' }))
})

test('H-3 boot turns it off before the app\'s modules load (before ready), from the one read of the saved file', () => {
  const boot = readFileSync('src/main/boot.ts', 'utf8')
  const off = boot.indexOf('if (hardwareAccelerationOff(saved)) app.disableHardwareAcceleration()'), load = boot.indexOf("createRequire(__filename)(join(__dirname, 'index.cjs'))")
  assert.ok(off > 0 && load > off, 'turned off before index.cjs loads')
  assert.match(boot, /resolveLanguage\(savedLanguage\(saved\), systemLanguages\(\)\)/)
})

test('H-4 Settings: the switch, and a restart offered once it is saved', () => {
  const settings = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(settings, /<Toggle label=\{tr\('하드웨어 가속'\)\}/)
  assert.match(settings, /desktop\.replace\(await window\.morse\.updatePreferences\(\{ hardwareAcceleration: on \}\)\)/)
  assert.match(settings, /confirm: tr\('지금 다시 시작'\) \}\)\) await window\.morse\.relaunchApp\(\)/)
  for (const lang of ['en', 'ru']) {
    const words = JSON.parse(readFileSync(`src/shared/i18n/${lang}.json`, 'utf8')) as Record<string, string>
    for (const key of ['하드웨어 가속', '지금 다시 시작']) assert.ok(words[key], `${lang}: ${key}`)
  }
})
