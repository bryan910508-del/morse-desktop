import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-4 #2 (review 11-28 13:0x 3): ⌘/Ctrl+S does nothing in the media viewer, where tdesktop's viewer saves on
// QKeySequence::Save / SaveAs (media_view_overlay_widget.cpp:7411-7412). Here it is the viewer's own «저장» (save(), the
// button's), so whatever keeps that button away — a protected room (#80) — keeps the key away too.
test('⌘/Ctrl+S in the viewer is its «저장»', () => {
  const viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8')
  assert.match(viewer, /else if \(\(event\.metaKey \|\| event\.ctrlKey\) && !event\.altKey && event\.key\.toLowerCase\(\) === 's'\) \{ event\.preventDefault\(\); void save\(\) \}/)
})
