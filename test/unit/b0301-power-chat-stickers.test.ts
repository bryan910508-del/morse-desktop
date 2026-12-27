import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { stickerShouldPlay, watchSticker } from '../../src/renderer/src/history/sticker-playback'
import { defaultPreferences } from '../../src/shared/model'
import { preferencePatch } from '../../src/shared/validation'

// Review 12-02 19:0x (settings gaps D26, #174 P3): tdesktop's power saving has «Stickers in chats» (settings/
// settings_power_saving.cpp:148, PowerSaving::kStickersChat) — while it applies, a chat's moving sticker stays on its first
// frame. Desktop's power saving had media and interface options but none for stickers. An option like the others: chosen,
// or applied by power saving on (always, or a low battery). The panel and a pack's sheet are not this option's.
test('P-1 an option, off by default', () => {
  assert.equal((defaultPreferences as unknown as { pauseChatStickers?: boolean }).pauseChatStickers, false)
  assert.equal((preferencePatch({ pauseChatStickers: true }) as { pauseChatStickers?: boolean }).pauseChatStickers, true)
  assert.throws(() => preferencePatch({ pauseChatStickers: 'yes' }))
})

test('P-2 a still sticker does not play and goes back to its first frame; let go, it plays again', () => {
  assert.equal(stickerShouldPlay({ moves: true, onScreen: true, hidden: false, still: true } as never), false)
  let plays = 0, pauses = 0
  const video = { currentTime: 3, play: () => { plays++; return Promise.resolve() }, pause: () => { pauses++ } } as unknown as HTMLVideoElement
  const watch = watchSticker(video) as unknown as { setMoves(moves: boolean): void; setStill(still: boolean): void; stop(): void }
  watch.setMoves(true)
  assert.equal(plays, 1)
  assert.equal(typeof watch.setStill, 'function', 'setStill')
  watch.setStill(true)
  assert.ok(pauses >= 1)
  assert.equal(video.currentTime, 0, 'its first frame')
  watch.setStill(false)
  assert.equal(plays, 2)
  watch.stop()
})

test('P-3 the chat\'s sticker takes the option; Settings › 절전 holds it', () => {
  const message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(message, /const stillStickers = usePowerSaving\(\)\.effective\('pauseChatStickers'\)/)
  // Bundle 0315 (D13 beside it): loop comes first, still after it.
  assert.equal((message.match(/<StickerVideo src=\{ready\.url\} loop=\{loopStickers\} still=\{stillStickers\} \/>/g) ?? []).length, 2)
  assert.match(readFileSync('src/renderer/src/app/power-saving.ts', 'utf8'), /'pauseChatStickers'/)
  const settings = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(settings, /option\('pauseChatStickers', tr\('대화 스티커 멈추기'\)/)
  for (const lang of ['en', 'ru']) {
    const words = JSON.parse(readFileSync(`src/shared/i18n/${lang}.json`, 'utf8')) as Record<string, string>
    assert.ok(words['대화 스티커 멈추기'], lang)
  }
})
