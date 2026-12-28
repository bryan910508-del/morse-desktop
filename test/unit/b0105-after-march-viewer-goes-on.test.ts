// Carried from the line after March (5319fe3d ★1).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-34 ★1 (reports/desktop/2026-12-14-p2-gaps-34.md).
test('★1 a video in the viewer goes on when another app or window is clicked — tdesktop pauses only for a call (media_view_overlay_widget.cpp:960-972)', () => {
  for (const place of ['src/renderer/src/media/media-viewer.tsx', 'src/renderer/src/channels/channel-media-viewer.tsx']) {
    const source = readFileSync(place, 'utf8')
    assert.doesNotMatch(source, /addEventListener\('blur', pause\)/, `${place}: no pause when the window loses focus`)
    assert.match(source, /player\.current\?\.pause\(\)/, `${place}: closing the viewer still stops it`)
  }
})
