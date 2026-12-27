// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4; lib_base de35c7ab),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { BrowserWindow, screen } from 'electron'

// D19 (#174): the panel tdesktop shows while ⌘Q is held (lib_base base/platform/mac/base_confirm_quit.mm @de35c7ab
// :86-140) — borderless and rounded, dark (white 0.2 at 0.75), one line in the middle of the screen, over the windows,
// never taking the focus or the mouse. A page of its own: no script, no preload, nothing it may load.
const width = 320, height = 72
export function quitPanelPage(text: string): string {
  const shown = text.replace(/[&<>"']/g, letter => `&#${letter.charCodeAt(0)};`)
  return '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">' +
    '<style>html,body{margin:0;height:100%;background:transparent;overflow:hidden}' +
    'div{box-sizing:border-box;height:100%;display:flex;align-items:center;justify-content:center;padding:0 16px;border-radius:14px;' +
    'background:rgba(51,51,51,.75);color:#fff;font:500 20px -apple-system,BlinkMacSystemFont,sans-serif;text-align:center}</style>' +
    `</head><body><div>${shown}</div></body></html>`
}
export class QuitPanel {
  private window: BrowserWindow | null = null
  show(text: string): void {
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
    const bounds = { width, height, x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + (area.height - height) / 2) }
    if (!this.window || this.window.isDestroyed()) {
      this.window = new BrowserWindow({ ...bounds, show: false, frame: false, transparent: true, hasShadow: false, resizable: false, movable: false,
        minimizable: false, maximizable: false, fullscreenable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, webSecurity: true,
          webviewTag: false, devTools: false, spellcheck: false, navigateOnDragDrop: false } })
      this.window.setIgnoreMouseEvents(true)
      this.window.setAlwaysOnTop(true, 'pop-up-menu')
      this.window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      this.window.webContents.on('will-navigate', event => event.preventDefault())
    } else this.window.setBounds(bounds)
    void this.window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(quitPanelPage(text))}`).catch(() => {})
    this.window.showInactive()
  }
  hide(): void { if (this.window && !this.window.isDestroyed()) this.window.hide() }
  close(): void { if (this.window && !this.window.isDestroyed()) this.window.destroy(); this.window = null }
}
