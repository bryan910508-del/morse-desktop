import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { startVoiceRecorder } from '../../src/renderer/src/history/voice-capture-format'

// 12-25 (two records of a stopped «Morse Phase1 Helper», 12-24 20:58 · 21:00): the Mac's AAC encoder, given two channels
// at 64 kbps, halves their rate inside and asks for its input twice for one packet; Chromium's encoder ends its process at
// the second asking. A microphone of two channels stays two channels though one is asked for (measured 12-25 with
// Chromium's own fake device), so each recording began with that stop and went on at twice the size. Rates other than
// 44.1 and 48 kHz are refused by one encoder or another (Bluetooth 16 kHz at 64 kbps; 96 kHz at any). tdesktop records one channel at
// 48 kHz whatever the microphone gives (media_audio_capture.cpp:393-397, 467-470): such an input is made that first.
class FakeRecorder {
  static made: FakeRecorder[] = []
  state = 'inactive'; ondataavailable: ((event: { data: { size: number } }) => void) | null = null; onerror: (() => void) | null = null
  private stopped: (() => void)[] = []
  constructor(readonly input: unknown, readonly options: { mimeType: string; audioBitsPerSecond?: number }) { FakeRecorder.made.push(this) }
  get audioBitsPerSecond(): number { return this.options.audioBitsPerSecond ?? 128000 }
  addEventListener(type: string, listener: () => void): void { if (type === 'stop') this.stopped.push(listener) }
  start(): void { this.state = 'recording' }
  stop(): void { this.state = 'inactive'; for (const listener of this.stopped.splice(0)) listener() }
}
class FakeStream {
  constructor(readonly tracks: { kind: string }[]) {}
  getAudioTracks(): { kind: string }[] { return this.tracks.filter(track => track.kind === 'audio') }
  getVideoTracks(): { kind: string }[] { return this.tracks.filter(track => track.kind === 'video') }
}
const contexts: { options: { sampleRate?: number; sinkId?: { type: string } }; closed: boolean; linked: unknown[] }[] = [], outputs: { options: { channelCount?: number } }[] = []
class FakeContext {
  closed = false; linked: unknown[] = []
  constructor(readonly options: { sampleRate?: number; sinkId?: { type: string } }) { contexts.push(this) }
  createMediaStreamSource(stream: unknown): { connect(to: unknown): unknown } { return { connect: to => { this.linked = [stream, to]; return to } } }
  close(): Promise<void> { this.closed = true; return Promise.resolve() }
}
class FakeOutput { stream = new FakeStream([{ kind: 'audio' }]); constructor(_context: unknown, readonly options: { channelCount?: number }) { outputs.push(this) } }
Object.assign(globalThis, { MediaRecorder: FakeRecorder, AudioContext: FakeContext, MediaStreamAudioDestinationNode: FakeOutput, MediaStream: FakeStream })

const microphone = (settings: { channelCount?: number; sampleRate?: number }, more: { kind: string }[] = []): MediaStream => new FakeStream([...more, { kind: 'audio', getSettings: () => settings } as { kind: string }]) as unknown as MediaStream
const begin = (input: MediaStream): { steps: string[]; errors: () => number } => {
  FakeRecorder.made = []; contexts.length = 0; outputs.length = 0
  const steps: string[] = []; let errors = 0
  startVoiceRecorder(input, 'audio/mp4', { use: () => {}, data: () => {}, error: () => { errors++ }, step: (step, detail) => steps.push(detail ? `${step} ${detail}` : step) })
  return { steps, errors: () => errors }
}

test('a microphone of one channel at 44.1 or 48 kHz is recorded as it is', () => {
  for (const sampleRate of [44100, 48000]) {
    const input = microphone({ channelCount: 1, sampleRate })
    begin(input)
    assert.equal(FakeRecorder.made[0]!.input, input); assert.equal(contexts.length, 0)
    assert.equal(FakeRecorder.made[0]!.options.audioBitsPerSecond, 64000)
  }
})

test('two channels, or a rate an encoder refuses, become one channel at 48 kHz before the recorder', () => {
  for (const settings of [{ channelCount: 2, sampleRate: 48000 }, { channelCount: 2, sampleRate: 44100 }, { channelCount: 1, sampleRate: 16000 }, { channelCount: 1, sampleRate: 96000 }]) {
    const input = microphone(settings), said = begin(input)
    assert.equal(contexts.length, 1, JSON.stringify(settings))
    assert.deepEqual(contexts[0]!.options, { sampleRate: 48000, sinkId: { type: 'none' } }); assert.equal(outputs[0]!.options.channelCount, 1)
    assert.equal(contexts[0]!.linked[0], input); assert.equal(contexts[0]!.linked[1], outputs[0])
    assert.notEqual(FakeRecorder.made[0]!.input, input)
    assert.equal(FakeRecorder.made[0]!.options.audioBitsPerSecond, 64000)
    assert.ok(said.steps.includes('one-channel'))
  }
})

test('a round video keeps its picture beside the sound made one channel', () => {
  const picture = { kind: 'video' }
  begin(microphone({ channelCount: 2, sampleRate: 48000 }, [picture]))
  const given = FakeRecorder.made[0]!.input as FakeStream
  assert.deepEqual(given.getVideoTracks(), [picture]); assert.equal(given.getAudioTracks().length, 1)
})

test('what made it one channel is closed when the recording stops — not when a refused try gives way to the next', () => {
  const said = begin(microphone({ channelCount: 2, sampleRate: 48000 })), first = FakeRecorder.made[0]!
  first.onerror!()
  assert.equal(FakeRecorder.made.length, 2); assert.equal(contexts.length, 1)
  assert.equal(FakeRecorder.made[1]!.input, first.input); assert.equal(first.state, 'inactive')
  assert.equal(contexts[0]!.closed, false)
  FakeRecorder.made[1]!.stop()
  assert.equal(contexts[0]!.closed, true); assert.equal(said.errors(), 0)
})

test('the voice log keeps that step, and a post video\'s sound is taken at 48 kHz whatever the speakers run at', () => {
  assert.match(readFileSync('src/main/platform/voice-diagnostics.ts', 'utf8'), /'one-channel'/)
  assert.match(readFileSync('src/renderer/src/channels/channel-post-video.ts', 'utf8'), /unheardContext\(\{ sampleRate: 48000 \}\)/)
  // None of them waits for the speakers' clock.
  for (const file of ['history/voice-record.tsx', 'channels/inquiry-voice.tsx', 'channels/channel-post-video.ts']) assert.doesNotMatch(readFileSync(`src/renderer/src/${file}`, 'utf8'), /new AudioContext\(/, file)
})
