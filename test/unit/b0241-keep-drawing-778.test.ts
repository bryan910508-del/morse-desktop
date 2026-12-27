import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { keepDrawing } from '../../src/main/platform/keep-drawing'
import { ViewerSurface, viewerFrameName } from '../../src/main/platform/viewer-surface'
import { VoiceCaptures } from '../../src/main/platform/voice-captures'

// #778: a recording locked to go on by itself may have a picture opened over it (#754 · #516). Both need the covered chat window
// drawn, and whichever ended first slowed it for the other: the viewer's motion stopped, or the video became a still picture.
class Page extends EventEmitter { slowed = true; set = 0; setBackgroundThrottling(on: boolean): void { this.slowed = on; this.set++ } setWindowOpenHandler(): void {} }
class FakeWindow extends EventEmitter {
  gone = false; webContents = new Page()
  isDestroyed() { return this.gone } isFocused() { return false } isVisible() { return true } getBounds() { return { x: 0, y: 0, width: 900, height: 700 } }
  setContentProtection() {} focus() {} close() { this.emit('close'); this.gone = true; this.emit('closed') }
}
const target = { id: '0bf88632-7166-4c75-9c45-da9fb406aefa', chatId: 'c1' }
function scene() {
  const chat = new FakeWindow(), surface = new ViewerSurface(chat as never, 'darwin', { app: new EventEmitter() as never, screen: {} as never, focus() {}, key() {} })
  const captures = new VoiceCaptures(() => {}, () => {}, on => { keepDrawing(chat as never, 'record', on) })
  return { chat, page: chat.webContents,
    look() { surface.permit(false); assert.equal(surface.open({ url: 'about:blank', frameName: viewerFrameName }).action, 'allow'); surface.created(new FakeWindow() as never) }, away: () => surface.close(),
    record() { captures.reserve({ validate() {} }, target, captures.generationToken(), 'video'); captures.permissionReady(target); captures.activate(target) },
    sent: () => captures.complete(target), dropped: () => captures.clear() }
}

test('#778 a picture opened and closed while a video message records leaves the page drawn, until the recording ends', () => {
  for (const end of ['sent', 'dropped'] as const) {
    const it = scene(); it.record(); assert.equal(it.page.slowed, false)
    for (let i = 0; i < 2; i++) { it.look(); assert.equal(it.page.slowed, false); it.away(); assert.equal(it.page.slowed, false, 'the recording goes on') }
    it[end](); assert.equal(it.page.slowed, true, end)
  }
})

test('#778 a recording that ends under an open picture leaves the page drawn, until the picture is closed', () => {
  for (const end of ['sent', 'dropped'] as const) {
    const it = scene(); it.record(); it.look(); it[end](); assert.equal(it.page.slowed, false, 'the picture is still drawn by it')
    it.away(); assert.equal(it.page.slowed, true, end)
    it.look(); it.record(); it[end](); assert.equal(it.page.slowed, false); it.away(); assert.equal(it.page.slowed, true, 'the other way round')
  }
})

test('#778 each alone is as before, a reason said twice counts once, and one window\'s is not another\'s', () => {
  const it = scene(); it.look(); assert.equal(it.page.slowed, false); it.away(); assert.equal(it.page.slowed, true); it.record(); assert.equal(it.page.slowed, false); it.sent(); assert.equal(it.page.slowed, true); assert.equal(it.page.set, 4)
  const one = new FakeWindow(), other = new FakeWindow()
  keepDrawing(one as never, 'record', true); keepDrawing(one as never, 'record', true); keepDrawing(other as never, 'viewer', false); assert.deepEqual([one.webContents.set, other.webContents.set], [1, 0])
  keepDrawing(one as never, 'record', false); assert.equal(one.webContents.slowed, true)
  // A window closed while it recorded: nothing is asked of it any more.
  keepDrawing(other as never, 'record', true); other.gone = true; keepDrawing(other as never, 'record', false); assert.equal(other.webContents.set, 1)
})

test('#778 the value is set in one place, and the two that need it go there', () => {
  const root = join(process.cwd(), 'src'), sets = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(name => /\.tsx?$/.test(name) && readFileSync(join(root, name), 'utf8').includes('setBackgroundThrottling'))
  assert.deepEqual(sets.map(name => name.replaceAll('\\', '/')), ['main/platform/keep-drawing.ts'])
  assert.match(readFileSync(join(root, 'main/index.ts'), 'utf8'), /voiceErrorCode\(error\)\),\n[^\n]*\n  on=>\{if\(mainWindow\)keepDrawing\(mainWindow,'record',on\)\}[,)]/)
})
