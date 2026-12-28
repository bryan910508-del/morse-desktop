// Carried from the line after March (tests of 3b814a4f8).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
// ⑥ (b): the panel made every MP4 sticker of the chosen section at once, each `<video preload="auto">`, so opening it read
// and decoded the first frame of stickers nobody could see. tdesktop sets a player up only for the rows it paints
// (chat_helpers/stickers_list_widget.cpp:1945-1950 RowsInRange · :2283-2312 setupLottie/setupWebm). Now a panel's or a
// pack sheet's sticker gets its file once it comes near the view; the picture itself is the same.
test('⑥ the panel\'s and a pack sheet\'s stickers get their file only when they come near the view', async () => {
  const video = await import('../../src/renderer/src/history/sticker-video') as Record<string, unknown>
  const source = video.stickerVideoSource as ((src: string, lazy: boolean, near: boolean) => string | undefined) | undefined
  assert.equal(typeof source, 'function')
  assert.equal(source!('morse://app/__sticker/x', true, false), undefined, 'not near: no file read yet')
  assert.equal(source!('morse://app/__sticker/x', true, true), 'morse://app/__sticker/x')
  assert.equal(source!('morse://app/__sticker/x', false, false), 'morse://app/__sticker/x', 'a chat\'s bubble as before')
  assert.match(readFileSync('src/renderer/src/history/entity-panel.tsx', 'utf8'), /<StickerVideo src=\{item\.url\} lazy \/>/)
  assert.match(readFileSync('src/renderer/src/history/sticker-pack-sheet.tsx', 'utf8'), /<StickerVideo src=\{url\} lazy onReady=\{ready\} \/>/)
})
