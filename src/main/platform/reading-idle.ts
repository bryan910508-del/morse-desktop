// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.

// Review 11:1x ① (reports/desktop/2026-11-16-1217-open.md §4 ①): a window in front reads nothing while the person is away
// from it. tdesktop's MainWindow::markingAsRead needs `!session().updates().isIdle()` (mainwindow.cpp:597-607), and that idle
// is the presence's own: Updates::updateOnline marks it once no input came for config.offlineIdleTimeout while a window is
// active (api_updates.cpp:1005-1012; 30000 ms by default, mtproto_config.h:22). Input is the system's last input time or the
// app's own key, press, touch, wheel or activation (Application::lastNonIdleTime, application.cpp:1390-1394; eventFilter
// :723-770), and a mouse move while idle (mainwindow.cpp:664-670). Coming back, checkIdleFinish looks every 900 ms
// (api_updates.cpp:1064-1074) and the window reads what it shows again (window_controller.cpp:189-194 checkActivation).
// Here the same signal — the system's idle time, which the presence already uses (index.ts updatePresence) — closes the
// same gate as an open menu does: the window stays the one in front, reading only waits.
export const offlineIdleTimeout = 30000

export function systemIdle(idleMs: number): boolean { return idleMs >= offlineIdleTimeout }

export interface ReadingWindow { inFront: boolean; menuOpen: boolean; idleMs: number }
export function markingAsRead(window: ReadingWindow): boolean {
  return window.inFront && !window.menuOpen && !systemIdle(window.idleMs)
}

// The presence's look at the idle time tells whether the person went away or came back since it last looked.
export class IdleWatch {
  private idle = false
  get value(): boolean { return this.idle }
  changed(idleMs: number): boolean {
    const next = systemIdle(idleMs)
    if (next === this.idle) return false
    this.idle = next
    return true
  }
}
