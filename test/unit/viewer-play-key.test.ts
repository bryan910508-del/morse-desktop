import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as keys from '../../src/renderer/src/media/viewer-keys'

// P2 gaps 11-27 #1 (review 14:1x): Enter, Return and Space in tdesktop's media viewer pause or resume the playing video
// and never close it (media_view_overlay_widget.cpp:7417-7424); Esc closes (:7405-7410). Morse's viewers handed the
// keyboard to their «닫기» (data-autofocus, ui/layers.tsx:15), so Space or Enter pressed that button and the viewer
// closed — and after a click on «다음», Space pressed «다음» again. A control the person moved to with Tab still takes
// its own key; a text field (a story's reply) keeps its keys.

type PlayKey = (event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; isComposing?: boolean; target: unknown }) => boolean
const target = (tag: string, keyboardFocused = false) => ({ tagName: tag, isContentEditable: false, matches: (selector: string) => selector === ':focus-visible' && keyboardFocused })
const press = (k: string, on: unknown, extra: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; isComposing: boolean }> = {}) =>
  ({ key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: on, ...extra })

test('Space and Enter belong to the viewer — on the viewer, on the video, on a button a click left focused', () => {
  const playKey = (keys as Record<string, unknown>).viewerPlayKey as PlayKey | undefined
  assert.equal(typeof playKey, 'function', 'viewer-keys.ts viewerPlayKey')
  for (const on of [target('DIV'), target('VIDEO'), target('BUTTON')]) for (const k of [' ', 'Enter'])
    assert.equal(playKey!(press(k, on)), true, `${JSON.stringify(k)} on ${(on as { tagName: string }).tagName}`)
  assert.equal(playKey!(press(' ', target('BUTTON', true))), false, 'a button reached with Tab takes its own key')
  assert.equal(playKey!(press('Enter', target('A', true))), false)
  for (const field of [target('INPUT'), target('TEXTAREA'), { ...target('DIV'), isContentEditable: true }]) assert.equal(playKey!(press(' ', field)), false, 'a text field keeps its keys')
  for (const extra of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { isComposing: true }]) assert.equal(playKey!(press('Enter', target('DIV'), extra)), false, JSON.stringify(extra))
  for (const k of ['a', 'Escape', 'ArrowRight', 'Tab']) assert.equal(playKey!(press(k, target('DIV'))), false, k)
})

test('the key pauses a playing video and plays a paused one; without one it does nothing', async () => {
  const toggle = (keys as Record<string, unknown>).toggleViewerPlayback as ((player: unknown) => void) | undefined
  assert.equal(typeof toggle, 'function', 'viewer-keys.ts toggleViewerPlayback')
  const calls: string[] = []
  toggle!({ paused: false, ended: false, play: async () => { calls.push('play') }, pause: () => { calls.push('pause') } })
  toggle!({ paused: true, ended: false, play: async () => { calls.push('play') }, pause: () => { calls.push('pause') } })
  toggle!({ paused: true, ended: false, play: async () => { throw new Error('not allowed') }, pause: () => {} })
  toggle!(null)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, ['pause', 'play'])
})

const viewers = ['src/renderer/src/media/media-viewer.tsx', 'src/renderer/src/channels/channel-media-viewer.tsx', 'src/renderer/src/ui/photo-viewer.tsx',
  'src/renderer/src/stories/story-viewer.tsx', 'src/renderer/src/stories/own-story-viewer.tsx', 'src/renderer/src/channels/channel-stories.tsx']
test('every full-window viewer: the keyboard starts on the viewer, not on «닫기», and Space · Enter go through viewerPlayKey', () => {
  for (const file of viewers) {
    const source = readFileSync(file, 'utf8')
    assert.doesNotMatch(source, /aria-label=\{tr\('닫기'\)\} data-autofocus/, `${file}: «닫기» no longer takes the keyboard`)
    assert.match(source, /role="dialog" aria-modal="true" aria-label=\{[^\n]+?\} tabIndex=\{-1\} data-autofocus/, `${file}: the viewer does`)
    assert.match(source, /if \(viewerPlayKey\(event\)\) \{ event\.preventDefault\(\); event\.stopPropagation\(\);/, `${file}: Space · Enter`)
    assert.doesNotMatch(source, /event\.key === ' '/, `${file}: no Space of its own beside it`)
  }
  for (const file of viewers.slice(0, 2)) assert.match(readFileSync(file, 'utf8'), /toggleViewerPlayback\(player\.current\)/, `${file}: the video pauses or plays`)
  for (const file of viewers.slice(3)) assert.match(readFileSync(file, 'utf8'), /setPaused\(value => !value\)/, `${file}: the story pauses or plays`)
})
