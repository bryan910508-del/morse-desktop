import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { stickerShouldPlay, watchSticker } from '../../src/renderer/src/history/sticker-playback'

// Review 11-22 09:5x (reports/desktop/2026-11-22-sticker-playback-check.md #3–#5): an MP4 sticker plays only while it
// can be seen — on screen and in a window that is not hidden — as tdesktop's sticker panel pauses the lottie of rows out of
// view (StickersListWidget::checkVisibleLottie → pauseInvisibleLottieIn, stickers_list_widget.cpp:1988-2040 @42f8a36d4).
// One sticker view draws them all (bubble, panel, a pack's strip and sheet), so the rule lives there.

test('the rule: it moves, it is on screen, and the window is shown', () => {
  assert.equal(stickerShouldPlay({ moves: true, onScreen: true, hidden: false }), true)
  assert.equal(stickerShouldPlay({ moves: true, onScreen: false, hidden: false }), false, 'scrolled out of view')
  assert.equal(stickerShouldPlay({ moves: true, onScreen: true, hidden: true }), false, 'the window hidden')
  assert.equal(stickerShouldPlay({ moves: false, onScreen: true, hidden: false }), false, 'a still one stays on its frame (B472b)')
})

test('one shared observer: a sticker coming into view plays, going out pauses, the window hiding pauses all', () => {
  const observed = new Set<Element>()
  let callback: ((entries: { target: Element; isIntersecting: boolean }[]) => void) | null = null
  let made = 0
  class FakeObserver {
    constructor(cb: typeof callback) { callback = cb; made++ }
    observe(target: Element): void { observed.add(target) }
    unobserve(target: Element): void { observed.delete(target) }
    disconnect(): void { observed.clear() }
  }
  const listeners: (() => void)[] = []
  const page = { hidden: false, addEventListener: (_: string, listener: () => void) => { listeners.push(listener) } }
  const g = globalThis as unknown as { IntersectionObserver?: unknown; document?: unknown }
  const before = { observer: g.IntersectionObserver, document: g.document }
  g.IntersectionObserver = FakeObserver; g.document = page
  try {
    const video = () => { const state = { playing: false }; return { state, play: async () => { state.playing = true }, pause: () => { state.playing = false } } }
    const a = video(), b = video()
    const wa = watchSticker(a as unknown as HTMLVideoElement), wb = watchSticker(b as unknown as HTMLVideoElement)
    assert.equal(made, 1, 'one observer for every sticker')
    wa.setMoves(true); wb.setMoves(true)
    assert.equal(a.state.playing, false, 'not before it is known to be on screen')
    callback!([{ target: a as unknown as Element, isIntersecting: true }, { target: b as unknown as Element, isIntersecting: false }])
    assert.equal(a.state.playing, true); assert.equal(b.state.playing, false)
    callback!([{ target: a as unknown as Element, isIntersecting: false }])
    assert.equal(a.state.playing, false, 'scrolled out: paused')
    callback!([{ target: a as unknown as Element, isIntersecting: true }])
    page.hidden = true; for (const listener of listeners) listener()
    assert.equal(a.state.playing, false, 'window hidden: paused')
    page.hidden = false; for (const listener of listeners) listener()
    assert.equal(a.state.playing, true, 'shown again: the one on screen plays again')
    wa.stop(); wb.stop()
    assert.equal(observed.size, 0, 'unmounted: no longer watched')
  } finally { g.IntersectionObserver = before.observer; g.document = before.document }
})

test('the view: no play of its own; the duration tells the watcher whether it moves', () => {
  const view = readFileSync('src/renderer/src/history/sticker-video.tsx', 'utf8')
  assert.match(view, /= watchSticker\(element\)/)
  assert.match(view, /watch\.current\?\.setMoves\(moves\)/)
  assert.doesNotMatch(view, /video\.play\(\)/, 'playing is the watcher\'s, by what can be seen')
})
