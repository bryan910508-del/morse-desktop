import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { stickerMoves } from '../../src/shared/stickers'

// B472b, the receiving side (one rule in the three apps): an MP4 sticker of length 0 or a single frame is shown as that
// frame, still, and not repeated. Chromium's looping <video> restarts such a file without a pause; Telegram Desktop draws
// a sticker's still picture until its player has a frame (history_view_sticker.cpp:238-256) and keeps its loop to the
// clock (media_clip_ffmpeg.cpp:148-161). Measured in a hidden Electron 44.3.0 window on a local file (mvhd 0, mdhd 0,
// stts (1,0), stsz 1): the length reads Infinity first, then 0.
test('only a known length longer than one frame moves', () => {
  assert.equal(stickerMoves(Number.POSITIVE_INFINITY), false, 'before the length is known')
  assert.equal(stickerMoves(Number.NaN), false)
  assert.equal(stickerMoves(0), false, 'the B472 file')
  assert.equal(stickerMoves(0.04), false, 'a single frame at 25 fps or slower')
  assert.equal(stickerMoves(0.067), true, 'two frames')
  assert.equal(stickerMoves(1), true)
  assert.equal(stickerMoves(5), true)
})

const read = (path: string) => readFileSync(join(__dirname, '../../src/renderer/src', path), 'utf8')
test('one view draws every MP4 sticker: paused on its first frame, repeated only once it moves', () => {
  const view = read('history/sticker-video.tsx')
  // Review 12-02 19:0x (D13): the view now takes a `loop` prop for «스티커 반복 재생»; what this guards is the tag's own attribute.
  assert.doesNotMatch(view, /autoPlay|<video[^>]*\bloop\b/, 'no autoplay or loop attribute: a file of length 0 would restart without end')
  // D2 ⑥b (review 12-14 05:06): loaded at once when drawn — a panel's sticker only once near the view (lazy).
  assert.match(view, /preload=\{near \? 'auto' : 'none'\}/)
  // Review 11-22 09:5x: playing is the watcher's (sticker-playback.ts), only while it can be seen; a still one stays.
  // Review 12-02 19:0x (D13): and only while «스티커 반복 재생» asks it to (b0301-loop-stickers).
  assert.match(view, /onDurationChange=\{event => \{\n      const video = event\.currentTarget, moves = stickerMoves\(video\.duration\)\n      video\.loop = moves && loop\n      watch\.current\?\.setMoves\(moves\)/)
})

test('a bubble, the sticker panel and a pack\'s sheet all use it', () => {
  const places = { 'history/message.tsx': 2, 'history/entity-panel.tsx': 1, 'history/sticker-pack-sheet.tsx': 1 }
  for (const [path, count] of Object.entries(places)) {
    const source = read(path)
    assert.equal((source.match(/<StickerVideo src=\{/g) ?? []).length, count, path)
    assert.doesNotMatch(source, /<video[^>]*\bloop\b/, `${path}: no looping video of its own`)
  }
})
