// Carried from the line after March (tests of 8d968aeea).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-66 I2: Esc closed the side panel whole, from «공유된 미디어» or a person opened from a member too; its back button and a
// swipe go one step. tdesktop's Escape goes back through the panel's stack first (info_wrap_widget.cpp:1087-1091 · :1097-1106).
test('G66-I2 Esc in a side panel goes back a step where it has one', async () => {
  const { panelBack, pushPanelBack } = await import('../../src/renderer/src/window/panel-back')
  assert.equal(panelBack(), false, 'nothing registered')
  const done: string[] = []
  const lower = pushPanelBack(() => { done.push('info'); return true }), upper = pushPanelBack(() => false)
  assert.equal(panelBack(), false, 'the top panel answers: no step')
  upper()
  assert.equal(panelBack(), true); assert.deepEqual(done, ['info'])
  lower()
  assert.equal(panelBack(), false)
  assert.match(readFileSync('src/renderer/src/window/main-window.tsx', 'utf8'), /if \(state\.right\) \{ if \(!panelBack\(\)\) \{ controller\.setRight\(null\);[^\n]*return true \}/)
  assert.match(readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8'), /usePanelBack\(\(\) => \{ if \(steps\.current\.media && !steps\.current\.saved\) \{ setMedia\(false\); return true \} return false \}\)/)
  assert.match(readFileSync('src/renderer/src/info/person-panel.tsx', 'utf8'), /usePanelBack\(\(\) => \{ controller\.closePerson\(true\); return true \}\)/)
})
