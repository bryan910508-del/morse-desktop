import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Self-review of the mac vibrancy branch (reports/desktop/2026-11-19-mac-vibrancy.md «덧 2»), CONFIRMED by an independent
// read of 3be1daf..277730b.
const css = readFileSync('src/renderer/src/styles/window.css', 'utf8')

// 1: the update bar («Morse 업데이트», a direct child of the chat column) keeps its accent colour under glass.
test('1: the glass rule leaves the update bar\'s own colour', () => {
  assert.match(css, /:root\[data-glass="true"\] :is\(body, \.window, \.column-left, \.column-left > :not\(\.dialogs-update\), \.column-left \.top-bar, \.column-left \.notes-widget\) \{ background: transparent \}/)
})

// 2: with the title bar folded in (hiddenInset), a screen that fills the window and has no top bar (the passcode lock, the
// «업데이트 필요» gate, the loading and failure screens) must still move the window.
test('2: the full-window screens are a drag region on mac, their controls not', () => {
  assert.match(css, /:root\[data-platform="macOS"\] :is\(\.lock-screen, \.boot\) \{ -webkit-app-region: drag \}/)
  assert.match(css, /:root\[data-platform="macOS"\] :is\(\.lock-screen, \.boot\) :is\(button, input, textarea, select, a, label, \[role=button\]\) \{ -webkit-app-region: no-drag \}/)
})

// 3 · 4: the traffic lights' room is kept by every bar that can sit under them — the inquiry room alone in one column and
// the media viewer's top — and by none in full screen, where the lights are hidden (data-full-screen, main.tsx).
test('3 · 4: the lights\' room for the inquiry room in one column and the viewer top, and none in full screen', () => {
  assert.match(css, /:root\[data-platform="macOS"\]:not\(\[data-full-screen="true"\]\) :is\(\.column-left \.top-bar, \.top-bar\.leftmost, \.window\.one-column \.column-main \.inquiry-panel > \.top-bar, \.media-viewer-top\) \{ padding-left: 80px \}/)
  assert.match(readFileSync('src/renderer/src/main.tsx', 'utf8'), /event\.type === 'full-screen'\) document\.documentElement\.dataset\.fullScreen = String\(event\.value\)/)
})
