import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-14 ★4, second part (harness 12-06 03:0x): the chat header's info button and the name toggle the panel through toggleRight,
// which did not keep the choice — so the panel opened from the header never came back. Both ways now keep it the same way.
test('G14C-3 toggling the info panel keeps the choice as setting it does', () => {
  const ui = readFileSync('src/renderer/src/app/ui.ts', 'utf8')
  assert.match(ui, /toggleRight\(panel: Exclude<RightPanel, null>\): void \{ controller\.setRight\(state\.right === panel \? null : panel\) \}/)
})
