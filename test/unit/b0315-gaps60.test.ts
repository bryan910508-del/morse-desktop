import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// P2 gaps-60 (night queue «스스로», reports/desktop/2026-12-15-p2-gaps-60.md): the window's place — S, no new words.
// W1: the viewer's full screen on macOS is the simple kind (setSimpleFullScreen), which isFullScreen() misses — quit there and the
// screen's size could be saved as the window's; tdesktop's viewer is a window of its own and leaves the main one's place
// (media_view_overlay_widget.cpp:1137-1182 · window/main_window.cpp:944-990). The place is neither tracked nor saved then.
test('G60-W1 the viewer\'s simple full screen is no window size to keep', () => {
  const source = readFileSync('src/main/platform/window-state.ts', 'utf8')
  assert.match(source, /const covering = \(window: BrowserWindow\): boolean => window\.isFullScreen\(\) \|\| \(process\.platform === 'darwin' && window\.isSimpleFullScreen\(\)\)/)
  assert.match(source, /if \(!window \|\| window\.isDestroyed\(\) \|\| window\.isMinimized\(\) \|\| covering\(window\)\) return/)
  assert.match(source, /if \(window\.isMinimized\(\) \|\| covering\(window\) \|\| window\.isMaximized\(\)\) return/)
})
