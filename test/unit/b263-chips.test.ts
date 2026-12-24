import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { chatThemePalettes } from '../../src/shared/chat-themes'

// backlog #263 (review 12-07 14:3x, three apps alike — reports/marketing/2026-12-07-263-classic-contrast-common.md): the date
// chip's white words reach 4.5 over the brightest point under them — the classic light chip rgba(20,21,23,.60), and each
// picture theme's light chip as marketing's tokens.json now has it (alpha .60–.66; all twenty ≥ 4.62). Dark ones unchanged.

test('CH-1 the picture themes\' light chips are tokens.json\'s', () => {
  const light = Object.fromEntries(Object.entries(chatThemePalettes).map(([id, palette]) => [id, palette.light.chip]))
  assert.deepEqual(light, {
    // Review 12-07 15:3x (marketing 15:3x, Desktop's wide pictures ≥ 4.55): cloud .68 · aurora · aura .62 · stripes · drift .64.
    cloud: 'rgba(64,46,37,.68)', dawn: 'rgba(45,50,66,.66)', dusk: 'rgba(56,47,62,.66)', aurora: 'rgba(53,47,64,.62)', aura: 'rgba(62,47,35,.62)',
    olive: 'rgba(51,52,35,.6)', stripes: 'rgba(65,45,46,.64)', swirl: 'rgba(63,47,36,.6)', drift: 'rgba(60,49,34,.64)'
  })
})

test('CH-2 the classic light chip is the three apps\' rgba(20,21,23,.60)', () => {
  assert.match(readFileSync('src/renderer/src/styles/ui.css', 'utf8'), /:root\[data-theme=light\] \.service-pill \{ background: rgb\(20 21 23 \/ \.6\) \}/)
})
