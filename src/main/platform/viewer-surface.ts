import type { App, BrowserWindow, BrowserWindowConstructorOptions, Rectangle, Screen } from 'electron'
import { keepDrawing } from './keep-drawing'

// #516 (user 12-21: «사진을 키우면 왜 앱도 커지나, 사진만 전체 화면이면 되지 않나»): the media viewer has a window of its own, as
// tdesktop's OverlayWidget: over the whole of the screen the chat window is on, or small, and the chat window is never touched
// (media_view_overlay_widget.cpp updateGeometryToScreen · toggleFullScreen · moveToScreen). On macOS it is a panel, or it would open
// in a Space of its own beside a full-screen chat window (:942-948), over the menu bar and the Dock (overlay_widget_mac.mm
// updateStyles), and it leaves with the app (setHidesOnDeactivate).
// The window's page holds nothing: the chat window's page opens it empty and draws into it (renderer media/viewer-surface.tsx), so
// every request still comes from the chat window and the one check of who asks (guard, index.ts) stays as it was.
// - Only one window, and only when the page asked main for it just before; any other window.open is refused, as always.
// - It gets no preload, goes nowhere and opens nothing.
// - It is protected from capture from its birth, and again for every window made; what it shows decides whether that is lifted.
export const viewerFrameName = 'morse-viewer'
const permitFor = 2000
interface Hooks {
  app: Pick<App, 'on' | 'off'>; screen: Pick<Screen, 'getDisplayMatching'>
  key(window: BrowserWindow): void
  // It came to the front or left it: the person's presence counts it as the app (index.ts updatePresence).
  focus(): void
}
export class ViewerSurface {
  private permitted = 0
  private child: BrowserWindow | null = null
  private full = true
  private shown = false
  // The app in the background: a full viewer lies over every window, so it must not stay there.
  private readonly left = (): void => { if (this.full && this.shown) this.window?.hide() }
  private readonly back = (): void => { const window = this.window; if (window && this.shown && !window.isVisible()) { window.show(); window.focus() } }
  constructor(private readonly chat: BrowserWindow, private readonly platform: NodeJS.Platform, private readonly hooks: Hooks, private readonly now: () => number = Date.now) {
    // On macOS 'hide' is also said of a window that is only covered, as the chat window is by this one (and its isVisible() is
    // false then): there it is closed by who hides the chat window (index.ts hideToTray).
    if (platform !== 'darwin') chat.on('hide', () => this.close())
    chat.on('minimize', () => this.close())
  }
  get window(): BrowserWindow | null { return this.child && !this.child.isDestroyed() ? this.child : null }
  get focused(): boolean { return Boolean(this.window?.isFocused()) }
  // On screen, whatever is said of the chat window it covers.
  get seen(): boolean { return this.shown && Boolean(this.window?.isVisible()) }

  permit(full: boolean): void { this.full = full; this.permitted = this.now() + permitFor }
  open(details: { url: string; frameName: string }): { action: 'deny' } | { action: 'allow'; overrideBrowserWindowOptions: BrowserWindowConstructorOptions } {
    const allowed = this.now() < this.permitted && !this.window && details.url === 'about:blank' && details.frameName === viewerFrameName
    this.permitted = 0
    if (!allowed) return { action: 'deny' }
    return { action: 'allow', overrideBrowserWindowOptions: { ...this.place(), show: false, frame: false, resizable: false, minimizable: false, maximizable: false,
      skipTaskbar: true, backgroundColor: '#000000', title: 'Morse',
      ...(this.platform === 'darwin' ? { type: 'panel', enableLargerThanScreen: true, hasShadow: false, fullscreenable: false } : {}),
      webPreferences: { preload: undefined, spellcheck: false } } }
  }
  created(window: BrowserWindow): void {
    window.setContentProtection(true)
    this.child = window; this.shown = false
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', event => event.preventDefault())
    window.webContents.on('will-attach-webview', event => event.preventDefault())
    window.on('focus', this.hooks.focus); window.on('blur', this.hooks.focus)
    // The chat window is covered now, and it is its page that draws the viewer: its frames and timers must go on.
    keepDrawing(this.chat, 'viewer', true)
    if (this.platform === 'darwin') { this.hooks.app.on('did-resign-active', this.left); this.hooks.app.on('did-become-active', this.back) }
    this.hooks.key(window)
    let front = false
    window.on('close', () => { front = window.isFocused() })
    window.once('closed', () => {
      this.hooks.app.off('did-resign-active', this.left); this.hooks.app.off('did-become-active', this.back)
      if (this.child === window) this.child = null
      if (this.chat.isDestroyed()) return
      keepDrawing(this.chat, 'viewer', false)
      if (front) this.chat.focus()
      this.hooks.focus()
    })
  }
  // The page has drawn: shown now and not before, so no empty black window is seen.
  show(contentProtected: boolean): void {
    const window = this.window
    if (!window) return
    this.shape(window)
    window.setContentProtection(contentProtected)
    this.shown = true
    window.show(); window.focus()
  }
  // The same window, over the whole screen or in the chat window's place.
  setFull(full: boolean): void { this.full = full; const window = this.window; if (window) { this.shape(window); window.focus() } }
  protect(value: boolean): void { this.window?.setContentProtection(value) }
  close(): void {
    this.permitted = 0
    // close, not destroy: whether it was in front is asked then, and its page hears that it goes (pagehide).
    this.window?.close()
  }

  private place(): Rectangle {
    const chat = this.chat.getBounds()
    return this.full ? this.hooks.screen.getDisplayMatching(chat).bounds : chat
  }
  private shape(window: BrowserWindow): void {
    if (this.platform === 'darwin') { window.setAlwaysOnTop(this.full, 'pop-up-menu'); window.setHasShadow(!this.full); window.setBounds(this.place()) }
    // Windows: the window's own full screen (OverlayWidget::showAndActivate → showFullScreen), which covers the taskbar.
    else if (this.full) window.setFullScreen(true)
    else { window.setFullScreen(false); window.setBounds(this.place()) }
  }
}
