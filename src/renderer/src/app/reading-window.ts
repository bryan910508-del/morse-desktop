// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.

// Review 11:1x ①: whether the window reads what it shows — visible, focused and the person not away
// (MainWindow::markingAsRead's `!isIdle`, mainwindow.cpp:605-606; main's gate is src/main/platform/reading-idle.ts). Main
// says when the person went away or came back ('reading-idle', from the presence's look at the system's idle time); the
// app's own input ends it at once, as tdesktop's eventFilter calls updateNonIdle on a key, press, touch or wheel
// (application.cpp:723-738) and a mouse move while idle (mainwindow.cpp:664-670). Coming back, what reads is told to look
// again (window_controller.cpp:189-194 checkActivation).
interface ReadingDocument { visibilityState: string; hasFocus(): boolean }
let idle = false
const resumed = new Set<() => void>()

export function readingIdle(): boolean { return idle }
export function windowReading(page: ReadingDocument = document): boolean {
  return page.visibilityState === 'visible' && page.hasFocus() && !idle
}
export function setReadingIdle(value: boolean): void {
  if (idle === value) return
  idle = value
  if (!value) for (const listener of [...resumed]) listener()
}
// Self-review 6 F6: a menu over the window closed (main 'reading-resumed'); a window not away looks again.
export function readingResumed(): void {
  if (!idle) for (const listener of [...resumed]) listener()
}
export function onReadingResumed(listener: () => void): () => void {
  resumed.add(listener)
  return () => { resumed.delete(listener) }
}
interface InputTarget { addEventListener(type: string, listener: (event: { screenX?: number; screenY?: number }) => void, options: { capture: boolean; passive: boolean }): void }
// Before any list hears the input (capture), so the first wheel back is already one the window reads with. A mouse move
// counts only where the pointer really went somewhere else (tdesktop compares the global position, mainwindow.cpp:665).
export function listenReadingInput(target: InputTarget): void {
  const back = (): void => setReadingIdle(false)
  for (const type of ['keydown', 'pointerdown', 'touchstart', 'wheel']) target.addEventListener(type, back, { capture: true, passive: true })
  let last = ''
  target.addEventListener('mousemove', event => {
    const place = `${event.screenX ?? ''},${event.screenY ?? ''}`
    if (place === last) return
    last = place
    if (idle) back()
  }, { capture: true, passive: true })
}
