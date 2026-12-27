import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-11 #9 (reports/desktop/2026-12-05-p2-gaps-11.md, «정함(권장)») @42f8a36d4: the right button on the photo or video
// in the viewer opens its menu — the viewer's own actions, under the same rules as its buttons (OverlayWidget::
// handleContextMenu · fillContextMenuActions, media_view_overlay_widget.cpp:8589-8605 · :2288-2299; not on the bar above).
// The March merge (12-23): the right button opens the viewer's one menu, #481's (viewer-menu.ts), which holds these and more.
test('G11D-1 the chat viewer takes the right button: show in chat, copy, save, forward', () => {
  const viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8')
  assert.match(viewer, /onContextMenu=\{event => \{ event\.preventDefault\(\); showMenu\(pointFor\(event\)\) \}\}/)
  for (const row of ['chat', 'copy', 'forward', 'save']) assert.match(viewer, new RegExp(`\\n\\s+${row}: \\(\\) =>`), row)
  assert.doesNotMatch(viewer, /openViewerMenu/, 'one menu, not two')
})
