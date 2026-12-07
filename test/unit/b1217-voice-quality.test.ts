import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { startVoiceRecorder, voiceAudioConstraints, voiceBitsPerSecond } from '../../src/renderer/src/history/voice-capture-format'

// Review 11-30 19:3x ① (the user: «음질이 떨어진다»): the voice recorder asked the microphone for 16 kHz (nothing above
// 8 kHz kept) with Chromium's call processing on — echo cancellation, noise suppression and gain control, which make a
// voice sound under water, clipped and pumping — and left the AAC bitrate to the encoder. tdesktop records the raw input
// at 48 kHz (media_audio_capture.cpp:325-329, kCaptureFrequency = Player::kDefaultFrequency 48000, media_audio.h:62).
// Now: no rate asked, the three processings off, 64 kbps — and, as Chromium's AAC encoder may refuse a bitrate at start
// (EncodingError), a recorder that fails before any data starts again with the encoder's own choice. What the input and
// the encoder actually took is written to the voice log (voice-check.log, a rate and a bitrate only). AAC/M4A stays.

class FakeRecorder {
  static made: FakeRecorder[] = []
  state = 'inactive'; ondataavailable: ((event: { data: { size: number } }) => void) | null = null; onerror: (() => void) | null = null
  constructor(readonly input: unknown, readonly options: { mimeType: string; audioBitsPerSecond?: number }) { FakeRecorder.made.push(this) }
  get audioBitsPerSecond(): number { return this.options.audioBitsPerSecond ?? 128000 }
  start(): void { this.state = 'recording' }
  stop(): void { this.state = 'inactive' }
}
const input = { getAudioTracks: () => [{ getSettings: () => ({ sampleRate: 48000 }) }] } as unknown as MediaStream

test('①-a the microphone is asked for its raw input: no rate, no echo cancellation, noise suppression or gain control', () => {
  assert.deepEqual(voiceAudioConstraints, { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false })
  assert.equal(voiceBitsPerSecond, 64000)
  for (const file of ['src/renderer/src/history/voice-record.tsx', 'src/renderer/src/channels/inquiry-voice.tsx']) {
    const source = readFileSync(file, 'utf8')
    assert.match(source, /getUserMedia\(\{ audio: voiceAudioConstraints, video: false \}\)/, file)
    assert.match(source, /startVoiceRecorder\(input, voiceCaptureMime, \{/, file)
    assert.doesNotMatch(source, /sampleRate: 16000/, file)
  }
})

test('①-b 64 kbps first; a recorder that fails before any data starts again with the encoder\'s own choice, and says what it took', () => {
  ;(globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = FakeRecorder
  FakeRecorder.made = []
  const used: FakeRecorder[] = [], steps: string[] = []
  let errors = 0
  startVoiceRecorder(input, 'audio/mp4', { use: recorder => used.push(recorder as unknown as FakeRecorder), data: () => {}, error: () => { errors++ }, step: (step, detail) => steps.push(detail ? `${step} ${detail}` : step) })
  assert.equal(FakeRecorder.made[0]!.options.audioBitsPerSecond, 64000)
  FakeRecorder.made[0]!.onerror!()
  assert.equal(FakeRecorder.made.length, 2)
  assert.equal(FakeRecorder.made[1]!.options.audioBitsPerSecond, undefined)
  assert.equal(used.length, 2); assert.equal(used[1]!.state, 'recording'); assert.equal(errors, 0)
  assert.deepEqual(steps, ['recording-format 48000Hz 64000bps', 'bitrate-refused', 'recording-format 48000Hz 128000bps'])
  // Once data came, a failure is the recording's own.
  FakeRecorder.made[1]!.ondataavailable!({ data: { size: 10 } }); FakeRecorder.made[1]!.onerror!()
  assert.equal(errors, 1); assert.equal(FakeRecorder.made.length, 2)
})

test('①-c the voice log takes the format step with its rate and bitrate only', () => {
  const log = readFileSync('src/main/platform/voice-diagnostics.ts', 'utf8')
  assert.match(log, /'recording-format', 'bitrate-refused'/)
  assert.match(log, /\/\^\\d\{4,6\}Hz \\d\{4,7\}bps\$\//)
})
