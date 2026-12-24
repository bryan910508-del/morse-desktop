import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { releaseStickerVideo } from '../../src/renderer/src/history/sticker-release'

// Review 11-22 14:2x (reports/desktop/2026-11-22-sticker-panel-release.md): what a closed sticker panel leaves behind.
// tdesktop lets every player of the panel go when it has hidden — TabbedSelector::hideFinished → panelHideFinished →
// StickersListWidget::processPanelHideFinished → clearHeavyData → clearHeavyIn: sticker.webm = nullptr, lottie = nullptr
// (tabbed_selector.cpp:1079-1085, :1645-1650; stickers_list_widget.cpp:3144-3152, :3168-3175, :2010-2022 @42f8a36d4).
// A <video> taken off the page is only paused (HTML: removed from a document → pause) and keeps its source and decoder
// until it is collected, so each open and close of the panel would leave its MP4 players waiting.

const source = (path: string): string => readFileSync(path, 'utf8')

function fakeVideo() {
  // Release review 0.241.55 T1: the order is kept too — a load() while the source is still there reads it again.
  const state = { src: 'morse://app/__sticker/x', paused: false, loads: 0, calls: [] as string[] }
  return {
    state,
    pause: () => { state.paused = true; state.calls.push('pause') },
    load: () => { state.loads++; state.calls.push(state.src ? 'load:with-source' : 'load') },
    removeAttribute: (name: string) => { state.calls.push(`removeAttribute:${name}`); if (name === 'src') state.src = '' },
    getAttribute: (name: string) => name === 'src' && state.src ? state.src : null
  }
}

test('the panel opened and closed 10 times: no sticker video keeps its source or its player', () => {
  const left: ReturnType<typeof fakeVideo>[] = []
  for (let round = 0; round < 10; round++) {
    const panel = [fakeVideo(), fakeVideo(), fakeVideo()]
    for (const video of panel) releaseStickerVideo(video as unknown as HTMLVideoElement)
    left.push(...panel)
  }
  assert.equal(left.filter(video => video.state.src !== '').length, 0, 'no source left on a closed sticker')
  assert.equal(left.filter(video => !video.state.paused).length, 0, 'none left playing')
  assert.equal(left.filter(video => video.state.loads !== 1).length, 0, 'each one loaded empty once, which lets its player go')
  for (const video of left) assert.deepEqual(video.state.calls, ['pause', 'removeAttribute:src', 'load'], 'paused, its source taken, then loaded empty — in that order')
})

test('the one sticker view lets its video go when it leaves the page (bubble, panel, a pack\'s strip and sheet)', () => {
  const view = source('src/renderer/src/history/sticker-video.tsx')
  assert.match(view, /ref=\{ref\}/)
  assert.match(view, /return \(\) => \{[^}]*releaseStickerVideo\(element\)/)
  // Release review 0.241.55 T2: the element is the one taken when the view came, and the cleanup runs only when it leaves
  // (deps []) — with [src] a mounted sticker given a new source would be emptied and stay blank.
  assert.match(view, /useEffect\(\(\) => \{\s*const element = ref\.current/)
  assert.match(view, /return \(\) => \{[^}]*releaseStickerVideo\(element\)[^}]*\}\s*\}, \[\]\)/, 'the release runs on leaving only')
  const message = source('src/renderer/src/history/message.tsx')
  const bubble = message.slice(message.indexOf('function StickerView('), message.indexOf('function SendingRing('))
  assert.ok(bubble.length > 0 && bubble.includes('<StickerVideo'))
  for (const [name, text] of [['entity-panel.tsx', source('src/renderer/src/history/entity-panel.tsx')], ['sticker-pack-sheet.tsx', source('src/renderer/src/history/sticker-pack-sheet.tsx')], ['message.tsx StickerView', bubble]]) {
    assert.doesNotMatch(text, /<video\b/, `${name}: its stickers go through StickerVideo`)
  }
})

test('nothing else is left open: no object URL, the panel\'s listeners undone, the caches bounded', () => {
  for (const path of ['src/renderer/src/history/sticker-video.tsx', 'src/renderer/src/history/sticker-release.ts', 'src/renderer/src/history/entity-panel.tsx', 'src/renderer/src/history/sticker-pack-sheet.tsx']) {
    assert.doesNotMatch(source(path), /createObjectURL/, `${path}: stickers are drawn from morse://, no URL to revoke`)
  }
  const panel = source('src/renderer/src/history/entity-panel.tsx')
  assert.equal((panel.match(/addEventListener\(/g) ?? []).length, (panel.match(/removeEventListener\(/g) ?? []).length)
  // Review 12-02 15:0x ③: one timer — the held press (b0218-emoji-hold-all-tones) — cleared on release, on leaving the cell and when the panel goes.
  assert.doesNotMatch(panel, /setInterval/)
  assert.equal((panel.match(/setTimeout\(/g) ?? []).length, 1)
  assert.match(panel, /useEffect\(\(\) => \(\) => \{ clearTimeout\(hold\.current\.timer\) \}, \[\]\)/)
  assert.match(source('src/main/accounts/sticker-library.ts'), /48 \* 1024 \* 1024/)
  assert.match(source('src/main/accounts/sticker-packs.ts'), /64 \* 1024 \* 1024/)
  assert.match(source('src/main/media/photo-previews.ts'), /previewBudget = 96 \* 1024 \* 1024, maxPreviews = 24/)
})
