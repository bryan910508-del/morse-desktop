import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as photoLoad from '../../src/renderer/src/history/photo-load'
import type { AutoDownloadKindSetting } from '../../src/shared/auto-download'

// #515 ② (12-21, the user's setting was «받지 않음» everywhere): automatic download turned on asks what is on screen at once, as
// tdesktop does when its setting is saved (auto_download_box.cpp «allowMoreTypes» → photoLoadSettingsChanged); and a sticker whose
// line dropped is asked again as a photo is.
const { nextPhotoLoad, photoLoadAsks, photoLoadStart, photoLoadView, photoRetryDelay } = photoLoad
const limitsAllowMore = (before?: AutoDownloadKindSetting, now?: AutoDownloadKindSetting): boolean => (photoLoad as { limitsAllowMore?(a: unknown, b: unknown): boolean }).limitsAllowMore!(before, now)
type Load = typeof photoLoadStart
const step = (state: Load, ...events: string[]): Load => events.reduce((value, event) => nextPhotoLoad(value, event as never), state)

test('#515 ②-1: a photo held back is asked once more when more may be loaded; one the person stopped, one on its way and one that is waiting are not touched', () => {
  const held = step(photoLoadStart, 'answered-none')
  assert.equal(photoLoadAsks(held), false)
  assert.equal(photoLoadAsks(step(held, 'allowed-more')), true)
  assert.equal(photoLoadView(step(held, 'allowed-more', 'answered-none'), true, false, false).fetches, true, 'still over the limit: the arrow again')
  for (const state of [photoLoadStart, step(photoLoadStart, 'pressed-cancel'), step(held, 'pressed-cancel'), step(held, 'pressed-download'), step(photoLoadStart, 'line-dropped'), step(photoLoadStart, 'refused')])
    assert.equal(step(state, 'allowed-more'), state)
})

test('#515 ②-2: only a limit that grew counts — a smaller one, the same one and the first look do not', () => {
  // The March setting: a kind on or off, and the rooms it comes from; a photo has no size of its own there.
  const at = (user: number, group: number, channel: number, on = true): AutoDownloadKindSetting => ({ on, sources: { user: user > 0, group: group > 0, channel: channel > 0 }, limit: 8 })
  assert.equal(limitsAllowMore(at(8, 8, 8, false), at(8, 8, 8)), true, 'turned on')
  assert.equal(limitsAllowMore(at(0, 0, 0), at(0, 8, 0)), true); assert.equal(limitsAllowMore(at(0, 8, 8), at(8, 0, 0)), true)
  for (const [before, now] of [[at(8, 8, 8), at(0, 8, 1)], [at(8, 8, 8), at(8, 8, 8)], [undefined, at(8, 8, 8)], [at(0, 0, 0), undefined]] as const) assert.equal(limitsAllowMore(before, now), false)
})

test('#515 ②-3: the tile listens to the setting, and a sticker keeps its ring and asks again by the photo\'s rule instead of ending as a word', () => {
  const source = readFileSync('src/renderer/src/history/message.tsx', 'utf8'), sticker = source.slice(source.indexOf('function StickerView('), source.indexOf('export function SendingRing('))
  assert.match(source.slice(source.indexOf('export function MediaTile('), source.indexOf('function photoRatio(')), /if \(more\) step\('allowed-more'\)/)
  assert.match(sticker, /useLineRetry\(load, step\)/); assert.match(sticker, /value === previewInterrupted\) step\('line-dropped'\)/); assert.match(sticker, /failed = load\.held/)
  let state = photoLoadStart; const waits: (number | null)[] = []
  for (let i = 0; i < 6; i++) { state = step(state, 'line-dropped'); waits.push(photoRetryDelay(state)); state = i < 5 ? step(state, 'retry') : state }
  assert.deepEqual(waits, [1000, 2000, 4000, 15000, 30000, null]); assert.equal(state.held, true)
  assert.equal(photoLoadAsks(step(state, 'line-back')), true)
  assert.match(readFileSync('src/main/accounts/session.ts', 'utf8'), /loadSticker\(chatId, request\) \}\)\s+\.catch\(error => \{ if \(error instanceof PreviewInterrupted\) return previewInterrupted; throw error \}\)/)
  assert.doesNotMatch(readFileSync('src/main/media/photo-previews.ts', 'utf8'), /async loadSticker[^]*?return null; throw error[^]*?private async download/)
})
