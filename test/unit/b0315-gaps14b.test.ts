import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-14 ★8 (reports/desktop/2026-12-06-p2-gaps-14.md, overnight «더») @42f8a36d4: the sticker pack strip turns an up-and-down wheel
// into a sideways scroll (StickersListFooter::scrollByWheelEvent, stickers_list_footer.cpp:960-985), as the chat list's folder tabs do.
test('G14B-1 the pack strip scrolls sideways on a plain wheel', () => {
  const source = readFileSync('src/renderer/src/history/entity-panel.tsx', 'utf8')
  assert.match(source, /<div className="entity-pack-strip" role="tablist" aria-label=\{tr\('스티커팩'\)\}\n\s*onWheel=\{event => \{ if \(event\.deltaX \|\| !event\.deltaY\) return; event\.currentTarget\.scrollLeft \+= event\.deltaY \}\}>/)
})
