import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// 1-07 release review P1 (review 11-30 07:1x 2): the window draws the open layers while the app is locked — main-window.tsx
// keeps <LayerHost /> beside <LockScreen /> (the lock screen's own «로그아웃» confirmBox needs it), the layers stay in the ui
// state (locking leaves activeAccountUid as it is, so resetAccount does not run), and .layer (z-index 100, ui.css), the
// media and story viewers (110) sit above .lock-screen (40, auth.css): a media viewer, a story, a forward box or the photo
// box open when the app locks stays over the lock screen. tdesktop's lock hides every layer and closes the media viewer:
// Application::lockByPasscode (core/application.cpp:1350-1359) → MainWindow::setupPasscodeLock ui_hideSettingsAndLayer
// (mainwindow.cpp:182-188), _mediaView->close() (:1355-1356).
test('the layers open when the app locks close before the lock screen is drawn; the lock screen keeps its own', () => {
  const window = readFileSync('src/renderer/src/window/main-window.tsx', 'utf8')
  // Review 12-03 18:1x ⓐ: through setLocked, which closes them and refuses new ones while locked (b0315-delta3-p3 X-1).
  assert.match(window, /useLayoutEffect\(\(\) => \{ controller\.setLocked\(locked\) \}, \[locked\]\)/)
  // Before the first early return, so it runs on every render path (hooks keep their order).
  assert.ok(window.indexOf('controller.setLocked(locked)') < window.indexOf('if (blocked) return'))
  assert.match(window, /if \(locked\) return <><LockScreen \/><LayerHost \/><ToastHost \/><\/>/)
  const ui = readFileSync('src/renderer/src/app/ui.ts', 'utf8')
  assert.match(ui, /closeAllLayers\(\): void \{\n\s+const layers = state\.layers\n\s+set\(\{ layers: \[\] \}\)\n\s+for \(const layer of layers\) layer\.onClose\?\.\(\)/)
})
