import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as stickers from '../../src/shared/stickers'

// backlog #368 (review 12-16 22:5x, contracts/sticker-encode-limits-368.md): a sticker made from a video is encoded the way
// Telegram's editor makes one — 512², at most 30 fps (MediaEditorValues.swift:1991-1996), about 240 kbps
// (MediaEditorVideoFFMpegWriter.swift:49), no sound (:2032) — and not at the highest quality, which gave the user's pack
// 2–3 Mbps stickers of up to 1.36 MB (contracts/ios-0107-sticker-ti-renderer.md §12). The codec stays avc1 MP4, which the
// three apps' players read.
const values = stickers as unknown as Record<string, unknown>
const swift = readFileSync('native/morse-media/main.swift', 'utf8')
const crop = swift.slice(swift.indexOf('func cropVideo('), swift.indexOf('final class Recognition'))

test('the sticker video numbers: 30 frames a second, 240 kbps', () => {
  assert.equal(values.stickerVideoFrameRate, 30)
  assert.equal(values.stickerVideoBitrate, 240_000)
})

test('main hands the helper the frame rate and the bitrate with the side', () => {
  const main = readFileSync('src/main/platform/media-helper.ts', 'utf8')
  assert.match(main, /side, fps: stickerVideoFrameRate, bitrate: stickerVideoBitrate, \.\.\.\(kind === 'mp4' && range \? range : \{\}\)/)
})

test('the helper writes H.264 at the bitrate asked, at most 30 fps, with no sound — not the highest-quality preset', () => {
  assert.ok(crop.length > 0)
  assert.doesNotMatch(crop, /AVAssetExportPresetHighestQuality|AVAssetExportSession/)
  assert.match(crop, /AVVideoCodecKey: AVVideoCodecType\.h264/)
  assert.match(crop, /AVVideoAverageBitRateKey: bitrate/)
  assert.match(crop, /min\(fps, max\(1, rate\.isFinite && rate > 0 \? Int\(rate\.rounded\(\)\) : fps\)\)/)
  assert.doesNotMatch(crop, /withMediaType: \.audio|mediaType: \.audio/)
  assert.match(swift, /let fps = min\(60, max\(1, request\["fps"\] as\? Int \?\? 30\)\), bitrate = min\(4_000_000, max\(64_000, request\["bitrate"\] as\? Int \?\? 240_000\)\)/)
})
