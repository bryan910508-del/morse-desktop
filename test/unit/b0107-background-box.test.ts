import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// The user on Desktop (review 12-07 17:0x 덧): in the background box «가로 · 세로는 뭐고, 밝기는 아래에 있어서 밝기를 눈으로
// 확인할 수 없다». So: the preview stays in sight while anything is adjusted (beside the controls in a wide box, fixed on top
// in a narrow one); a photo is placed by dragging it in the preview (or the arrow keys), not by two unnamed sliders; the
// brightness slider sits right under the preview. tdesktop keeps its dimming slider on the preview itself and repaints as it
// moves (boxes/background_preview_box.cpp:327-397, cited only).

test('BB-1 dragging the photo moves what shows, clamped — dragging right shows more of its left', async () => {
  const shared = await import('../../src/shared/chat-background') as { dragPosition?(start: { x: number; y: number }, dx: number, dy: number, width: number, height: number): { x: number; y: number } }
  assert.equal(typeof shared.dragPosition, 'function')
  const at = shared.dragPosition!
  assert.deepEqual(at({ x: 50, y: 50 }, 40, 0, 400, 300), { x: 40, y: 50 })
  assert.deepEqual(at({ x: 50, y: 50 }, 0, -30, 400, 300), { x: 50, y: 60 })
  assert.deepEqual(at({ x: 5, y: 95 }, 400, -300, 400, 300), { x: 0, y: 100 })
  assert.deepEqual(at({ x: 50, y: 50 }, 3, 0, 0, 0), { x: 50, y: 50 }, 'no size: no move')
})

test('BB-2 the preview and the brightness slider stand together, apart from the controls; no position sliders', () => {
  const box = readFileSync('src/renderer/src/boxes/chat-background-box.tsx', 'utf8')
  assert.match(box, /<div className="background-layout">\s*<div className="background-stage">/)
  const stage = box.slice(box.indexOf('<div className="background-stage">'), box.indexOf('<div className="background-controls">'))
  assert.ok(stage.includes('className="background-preview'), 'the preview is in the stage')
  assert.ok(stage.includes("tr('밝기 {0}{1}'"), 'the brightness slider is in the stage, under the preview')
  assert.ok(stage.includes("tr('사진을 끌어 위치를 맞춰요')"), 'the hint for a photo is in the stage')
  assert.doesNotMatch(box, /tr\('가로 위치'\)|tr\('세로 위치'\)/)
  assert.match(box, /onPointerDown=\{photo \? startDrag : undefined\}/)
  assert.match(box, /onKeyDown=\{photo \? nudge : undefined\}/)
})

test('BB-3 wide: two columns with the stage kept in view; narrow: the stage fixed on top', () => {
  const css = readFileSync('src/renderer/src/styles/notes.css', 'utf8')
  assert.match(css, /\.background-layout \{ display: grid; grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\)/)
  assert.match(css, /\.background-stage \{ position: sticky; top: 0/)
  assert.match(css, /@media \(max-width: 760px\) \{ \.background-layout \{ grid-template-columns: 1fr \}/)
  for (const lang of ['en', 'ru']) assert.ok(JSON.parse(readFileSync(`src/shared/i18n/${lang}.json`, 'utf8'))['사진을 끌어 위치를 맞춰요'], lang)
})
