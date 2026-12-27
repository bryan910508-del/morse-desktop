import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { applyVideoKey, videoKeyAction } from '../../src/renderer/src/media/viewer-keys'
import { readVideoVolume, saveVideoVolume } from '../../src/renderer/src/media/viewer-volume'

// P2 gaps-6 #8 · #9 (review 12-05 10:05): the video keys of tdesktop's viewer (OverlayWidget::handleKeyPress,
// media_view_overlay_widget.cpp:7330-7404 @42f8a36d4 — K pauses, J/L go back and on ten seconds, and in full screen 0 starts
// over, 1–9 start at 10–90 %, ←/→ go five seconds) and its one video volume kept across videos and runs
// (settings().videoVolume, :705-706 · :5660-5686).
const key = (code: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; isComposing: boolean }> = {}, value = code.replace(/^Key|^Digit/, '').toLowerCase()) =>
  ({ code, key: value, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods })

test('VV-1 K · J · L anywhere in the viewer; 0–9 and ←/→ only in full screen; no chord', () => {
  assert.deepEqual(videoKeyAction(key('KeyK'), false), { kind: 'toggle' })
  assert.deepEqual(videoKeyAction(key('KeyJ'), false), { kind: 'seek', by: -10 })
  assert.deepEqual(videoKeyAction(key('KeyL'), false), { kind: 'seek', by: 10 })
  assert.deepEqual(videoKeyAction(key('KeyL', {}, 'ㅣ'), false), { kind: 'seek', by: 10 })
  assert.equal(videoKeyAction(key('Digit5'), false), null)
  assert.equal(videoKeyAction(key('ArrowLeft', {}, 'ArrowLeft'), false), null)
  assert.deepEqual(videoKeyAction(key('Digit0'), true), { kind: 'at', fraction: 0 })
  assert.deepEqual(videoKeyAction(key('Digit7'), true), { kind: 'at', fraction: 0.7 })
  assert.deepEqual(videoKeyAction(key('ArrowLeft', {}, 'ArrowLeft'), true), { kind: 'seek', by: -5 })
  assert.deepEqual(videoKeyAction(key('ArrowRight', {}, 'ArrowRight'), true), { kind: 'seek', by: 5 })
  for (const mods of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }, { isComposing: true }]) assert.equal(videoKeyAction(key('KeyK', mods), true), null)
})

test('VV-2 a seek stays inside the video; a start-at plays from there', () => {
  const player = { paused: true, currentTime: 3, duration: 60, played: 0, play() { this.played++; this.paused = false; return Promise.resolve() }, pause() { this.paused = true } }
  applyVideoKey(player, { kind: 'seek', by: -10 }); assert.equal(player.currentTime, 0)
  applyVideoKey(player, { kind: 'seek', by: 10 }); assert.equal(player.currentTime, 10)
  player.currentTime = 55; applyVideoKey(player, { kind: 'seek', by: 10 }); assert.equal(player.currentTime, 60)
  applyVideoKey(player, { kind: 'at', fraction: 0.5 }); assert.equal(player.currentTime, 30); assert.equal(player.played, 1)
  applyVideoKey(player, { kind: 'toggle' }); assert.equal(player.paused, true)
  const live = { ...player, duration: Number.POSITIVE_INFINITY, currentTime: 7 }
  applyVideoKey(live, { kind: 'at', fraction: 0.5 }); assert.equal(live.currentTime, 7)
})

test('VV-3 one video volume, kept: what is saved is read back; nothing saved, broken or no storage is full and not muted', () => {
  const items = new Map<string, string>()
  const storage = { getItem: (name: string) => items.get(name) ?? null, setItem: (name: string, value: string) => { items.set(name, value) } }
  assert.deepEqual(readVideoVolume(storage), { volume: 1, muted: false })
  saveVideoVolume(storage, { volume: 0.35, muted: true })
  assert.deepEqual(readVideoVolume(storage), { volume: 0.35, muted: true })
  for (const raw of ['{', '{"volume":7,"muted":false}', '{"volume":"x"}', 'null']) { items.clear(); items.set([...items.keys()][0] ?? 'morse.viewerVideoVolume', raw); assert.deepEqual(readVideoVolume(storage), { volume: 1, muted: false }, raw) }
  assert.deepEqual(readVideoVolume(null), { volume: 1, muted: false })
  const throwing = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
  assert.deepEqual(readVideoVolume(throwing), { volume: 1, muted: false })
  assert.doesNotThrow(() => saveVideoVolume(throwing, { volume: 0.5, muted: false }))
})

test('VV-4 both viewers take the keys and keep the volume', () => {
  for (const file of ['src/renderer/src/media/media-viewer.tsx', 'src/renderer/src/channels/channel-media-viewer.tsx']) {
    const source = readFileSync(file, 'utf8')
    assert.match(source, /useVideoKeys\(player, /, file)
  }
  const chat = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8'), channel = readFileSync('src/renderer/src/channels/channel-media-viewer.tsx', 'utf8')
  assert.match(chat, /onVolumeChange=\{event => keepVideoVolume\(event\.currentTarget\)\}/); assert.match(chat, /applyStoredVolume\(element\)/)
  // #454 (the user 12-20): a channel's sound off is this run's only; how loud is kept as here.
  assert.match(channel, /keepVideoLevel\(event\.currentTarget\)/); assert.match(channel, /applyStoredLevel\(element\)/)
})
