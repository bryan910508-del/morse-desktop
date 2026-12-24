import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { startVoiceRecorder } from '../../src/renderer/src/history/voice-capture-format'

// Review 11-30 19:3x ② (the user: picture and sound of video messages): the round video took the microphone with
// Chromium's call processing on and the encoder's own audio bitrate (as the voice did, ①), drew the camera onto its
// canvas on a 33 ms timer (frames dropped or doubled against the camera's own), kept recording behind a hidden window,
// asked the camera for 640 and scaled with the default smoothing, and recorded the picture unmirrored while the circle
// shows it mirrored. tdesktop mirrors the recorded frame (round_video_recorder.cpp:781 mirrorYUV420P) so the sender's
// preview and what is received agree. 400 px and 2 Mbps are tdesktop's and stay.

class FakeRecorder {
  static made: FakeRecorder[] = []
  state = 'inactive'; ondataavailable: ((event: { data: { size: number } }) => void) | null = null; onerror: (() => void) | null = null
  constructor(readonly input: unknown, readonly options: Record<string, unknown>) { FakeRecorder.made.push(this) }
  get audioBitsPerSecond(): number { return Number(this.options.audioBitsPerSecond ?? 128000) }
  start(): void { this.state = 'recording' }
  stop(): void { this.state = 'inactive' }
}

test('②-a the round video\'s recorder takes the voice\'s 64 kbps rule, with its picture bitrate on both tries', () => {
  ;(globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = FakeRecorder
  FakeRecorder.made = []
  const input = { getAudioTracks: () => [{ getSettings: () => ({ sampleRate: 48000 }) }] } as unknown as MediaStream
  startVoiceRecorder(input, 'video/mp4', { use: () => {}, data: () => {}, error: () => {}, step: () => {} }, 1000, { videoBitsPerSecond: 2_000_000 })
  FakeRecorder.made[0]!.onerror!()
  assert.deepEqual(FakeRecorder.made.map(each => each.options), [
    { mimeType: 'video/mp4', videoBitsPerSecond: 2_000_000, audioBitsPerSecond: 64000 }, { mimeType: 'video/mp4', videoBitsPerSecond: 2_000_000 }])
})

test('②-b the camera and the canvas: raw sound, 720 asked, drawn per camera frame, smoothed high, mirrored; hidden or left, it goes on (#754)', () => {
  const source = readFileSync('src/renderer/src/history/round-video-record.tsx', 'utf8')
  assert.match(source, /getUserMedia\(\{ audio: voiceAudioConstraints, video: \{ height: \{ ideal: 720 \}, facingMode: 'user' \} \}\)/)
  assert.match(source, /startVoiceRecorder\(new MediaStream\(\[\.\.\.canvas\.captureStream\(30\)\.getVideoTracks\(\), \.\.\.input\.getAudioTracks\(\)\]\), mimeType, \{/)
  assert.match(source, /\}, 1000, \{ videoBitsPerSecond: 2_000_000 \}\)/)
  assert.match(source, /camera\.requestVideoFrameCallback\(frame\)/)
  assert.doesNotMatch(source, /setInterval\(paint/)
  assert.match(source, /context\.imageSmoothingQuality = 'high'/)
  assert.match(source, /context\.setTransform\(-1, 0, 0, 1, roundVideoSide, 0\)/)
  assert.doesNotMatch(source, /visibilitychange|'blur'/)
})
