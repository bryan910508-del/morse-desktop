import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ViewerSurface, viewerFrameName } from '../../src/main/platform/viewer-surface'

// #516 (user 12-21: «사진을 키우면 왜 앱도 커지나, 사진만 전체 화면이면 되지 않나»). tdesktop's viewer is a window of its own; the chat window
// keeps its size and place (media_view_overlay_widget.cpp updateGeometryToScreen · showAndActivate · toggleFullScreen).
const display = { x: 0, y: 0, width: 1440, height: 900 }, second = { x: 1440, y: 0, width: 1920, height: 1080 }
class FakeWindow extends EventEmitter {
  said: string[] = []; gone = false; focusedNow = false; visible = false; bounds = { x: 100, y: 80, width: 900, height: 700 }; page = new EventEmitter()
  webContents = Object.assign(this.page, { setBackgroundThrottling: (on: boolean) => { this.said.push(`throttle ${on}`) }, openHandler: null as null | (() => unknown), setWindowOpenHandler: (handler: () => unknown) => { this.webContents.openHandler = handler } })
  getBounds() { return { ...this.bounds } } setBounds(next: typeof display) { this.bounds = { ...next }; this.said.push('bounds') }
  isDestroyed() { return this.gone } isFocused() { return this.focusedNow } isVisible() { return this.visible }
  show() { this.visible = true; this.said.push('show') } hide() { this.visible = false; this.said.push('hide') } focus() { this.focusedNow = true; this.said.push('focus') }
  setContentProtection(on: boolean) { this.said.push(`protect ${on}`) } setAlwaysOnTop(on: boolean, level?: string) { this.said.push(`top ${on} ${level ?? ''}`) } setHasShadow() {} setFullScreen(on: boolean) { this.said.push(`full ${on}`) }
  close() { this.emit('close'); this.gone = true; this.focusedNow = false; this.emit('closed') }
}
function scene(platform: NodeJS.Platform = 'darwin') {
  const chat = new FakeWindow(), app = new EventEmitter(), seen: string[] = []; let at = 1000
  const surface = new ViewerSurface(chat as never, platform, { app: app as never, screen: { getDisplayMatching: (rect: { x: number }) => ({ bounds: rect.x >= 1440 ? second : display }) } as never, focus: () => seen.push('focus'), key: () => {} }, () => at)
  const ask = (url = 'about:blank', frameName = viewerFrameName) => surface.open({ url, frameName })
  const open = (full = true) => { surface.permit(full); const answer = ask(); assert.equal(answer.action, 'allow'); const window = new FakeWindow(); if (answer.action === 'allow') window.bounds = { ...answer.overrideBrowserWindowOptions } as never; surface.created(window as never); return { window, options: (answer as { overrideBrowserWindowOptions: Record<string, unknown> }).overrideBrowserWindowOptions } }
  return { chat, app, surface, seen, ask, open, pass: (ms: number) => { at += ms } }
}

test('#516-1: no window opens but the viewer\'s, once, just after the page asked main for it', () => {
  const { surface, ask, pass, open } = scene()
  assert.deepEqual(ask(), { action: 'deny' }, 'not asked for')
  surface.permit(true); assert.equal(ask('https://example.com/').action, 'deny'); assert.equal(ask().action, 'deny', 'the leave was used up by the wrong one')
  surface.permit(true); assert.equal(ask('about:blank', 'other').action, 'deny')
  surface.permit(true); pass(3000); assert.equal(ask().action, 'deny', 'too late')
  const { options, window } = open()
  assert.deepEqual({ ...(options.webPreferences as object) }, { preload: undefined, spellcheck: false }); assert.equal(options.show, false)
  surface.permit(true); assert.equal(ask().action, 'deny', 'one at a time')
  assert.deepEqual(window.webContents.openHandler!(), { action: 'deny' }); let stopped = 0
  window.page.emit('will-navigate', { preventDefault: () => { stopped++ } }); assert.equal(stopped, 1, 'and it goes nowhere')
})

test('#516-2: it fills the screen the chat window is on; the chat window is not touched, only kept drawing', () => {
  const { chat, surface, open } = scene(); chat.bounds = { x: 1500, y: 50, width: 900, height: 700 }
  const before = { ...chat.bounds }, { window, options } = open()
  assert.deepEqual([options.x, options.y, options.width, options.height], [1440, 0, 1920, 1080]); assert.equal(options.type, 'panel')
  surface.show(false); assert.deepEqual(window.bounds, second); assert.ok(window.said.includes('top true pop-up-menu'))
  surface.setFull(false); assert.deepEqual(window.bounds, before, 'small: the chat window\'s place'); assert.ok(window.said.includes('top false pop-up-menu'))
  surface.setFull(true); assert.deepEqual(window.bounds, second)
  assert.deepEqual(chat.bounds, before); assert.deepEqual(chat.said, ['throttle false'])
  window.focusedNow = true; surface.close(); assert.deepEqual(chat.said, ['throttle false', 'throttle true', 'focus'])
})

test('#516-3: protected from capture from birth and for every window made; lifted only by what is shown', () => {
  const { surface, open } = scene()
  for (const guarded of [true, false]) {
    const { window } = open(); assert.equal(window.said[0], 'protect true'); assert.ok(!window.said.includes('show'))
    surface.show(guarded); assert.equal(window.said.filter(line => line.startsWith('protect')).at(-1), `protect ${guarded}`); assert.ok(window.said.lastIndexOf(`protect ${guarded}`) < window.said.indexOf('show'))
    surface.protect(true); assert.equal(window.said.at(-1), 'protect true'); surface.close()
  }
})

test('#516-4: it goes with the chat window hidden or minimized, and leaves the front with the app; a small one stays', () => {
  for (const way of ['hide', 'minimize']) { const { chat, surface, open } = scene('win32'); open(); surface.show(false); chat.emit(way); assert.equal(surface.window, null) }
  { const { chat, surface, open } = scene(); open(); surface.show(false); chat.emit('minimize'); assert.equal(surface.window, null) }
  const { app, surface, open } = scene(), { window } = open(); surface.show(false)
  app.emit('did-resign-active'); assert.equal(window.visible, false); app.emit('did-become-active'); assert.equal(window.visible, true)
  surface.setFull(false); app.emit('did-resign-active'); assert.equal(window.visible, true)
  surface.close(); assert.equal(app.listenerCount('did-resign-active') + app.listenerCount('did-become-active'), 0)
  const other = scene(); const made = other.open(); other.surface.show(false); other.surface.close(); assert.ok(!other.chat.said.includes('focus') || made.window.said.includes('focus'))
})

test('#516-5: Windows fills the screen by the window\'s own full screen, which covers the taskbar', () => {
  const { surface, open } = scene('win32'), { window, options } = open(); assert.equal(options.type, undefined)
  surface.show(false); assert.ok(window.said.includes('full true')); surface.setFull(false); assert.ok(window.said.includes('full false')); assert.deepEqual(window.bounds, { x: 100, y: 80, width: 900, height: 700 })
})

test('#516-6: the three viewers draw into it, a lock closes it from main, the save box is its own, and nothing grows the chat window any more', () => {
  const main = readFileSync('src/main/index.ts', 'utf8'), read = (path: string): string => readFileSync(`src/renderer/src/${path}`, 'utf8')
  for (const path of ['media/media-viewer.tsx', 'channels/channel-media-viewer.tsx', 'ui/photo-viewer.tsx']) assert.match(read(path), /showLayer\(close => <InViewerWindow close=\{close\}>/, path)
  assert.match(main, /if \(screenLocked\) viewerSurface\?\.close\(\)/); assert.match(main, /if \(!screenLocked\) \{ viewerOpen = true; viewerSurface\?\.permit/)
  assert.match(main, /showSaveDialog\(viewerSurface\?\.window \?\? mainWindow, \{ title: tr\('첨부 저장'\)/)
  assert.match(main, /setWindowOpenHandler\(details => viewerSurface\?\.open\(details\) \?\? \{ action: 'deny' \}\)/)
  assert.doesNotMatch(main, /setSimpleFullScreen\(/)
  // An element of another window is not an instance of this one's class: what is copied is told by its tag.
  for (const path of ['media/media-viewer.tsx', 'channels/channel-media-viewer.tsx']) { assert.doesNotMatch(read(path), /instanceof HTML/); assert.doesNotMatch(read(path), /window\.addEventListener\('blur'/) }
  assert.match(read('app/shortcuts.ts'), /viewerWindowOf\(\)\?\.document\.hasFocus\(\)/)
})

// Phase1 12-22 01:18: covering the chat window whole, the viewer was closed within 2 ms of being shown — on macOS Electron says 'hide' of a
// window that is only covered (NSWindowDelegate windowDidChangeOcclusionState), and its isVisible() is false then.
test('#516-7: macOS says «hidden» of a chat window the viewer covers — the viewer stays, and the person is still here', () => {
  const { chat, surface, open } = scene(); open(); surface.show(false); assert.equal(surface.seen, true)
  chat.emit('hide'); assert.notEqual(surface.window, null); assert.equal(surface.seen, true)
  surface.close(); assert.equal(surface.seen, false)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /function hideToTray\(window: BrowserWindow\): void \{[^}]*\{\}\)\n  viewerSurface\?\.close\(\)\n\}/, 'really hidden: closed by who hides it')
  assert.match(main, /Boolean\(\(window\?\.isVisible\(\) \|\| viewerSurface\?\.seen\) && !window\?\.isMinimized\(\)\)/, 'online while a photo is looked at')
  assert.match(main, /appActive: \(\) => Boolean\(viewerSurface\?\.focused \|\| \(mainWindow/)
})

// #667 (review 12-24): on macOS the viewer lies over everything, so the box of an invite link, or the chat of a notification, opened unseen under it.
test('#667 what a link or a notification opens is not under the viewer; the Dock and the tray leave it', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /function showForTarget\(\): void \{ viewerSurface\?\.close\(\); showWindow\(\) \}/)
  assert.match(main, /if \(app\.isReady\(\) && settings\) \{ showForTarget\(\); emit\(\{ type: 'open-link' \}\) \}/)
  for (const name of ['openNotificationChat', 'openNotificationInquiry', 'openNotificationChannel']) assert.match(main, new RegExp(`function ${name}\\([\\s\\S]*?if \\(!valid\\(\\)\\) return\n  showForTarget\\(\\)\n`), name)
  assert.match(main, /app\.on\('activate', \(\) => \{ if \(app\.isReady\(\) && settings\) showWindow\(\) \}\)/)
  const { surface, open } = scene(); open(); surface.show(false); surface.close(); assert.equal(surface.window, null)
})
