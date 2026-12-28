// Review 11-30 19:3x ① (the user: «음질이 떨어진다»): what a voice message is recorded from and at — the chat's bar
// (voice-record.tsx) and the inquiry room's (inquiry-voice.tsx) alike. tdesktop records the raw input at 48 kHz
// (media_audio_capture.cpp:325-329, kCaptureFrequency = Player::kDefaultFrequency 48000, media_audio.h:62): so no rate is
// asked (the device's own, 48 kHz on most), and Chromium's call processing — echo cancellation, noise suppression, gain
// control, made for calls — is off. The file stays AAC in M4A: the three apps' players take only that (forward-media-format.ts).
export const voiceAudioConstraints: MediaTrackConstraints = { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false }
export const voiceBitsPerSecond = 64000
export interface VoiceRecorderHooks { use(recorder: MediaRecorder): void; data(event: BlobEvent): void; error(): void; step(step: string, detail?: string): void }
// 12-25: tdesktop records one channel at 48 kHz whatever the microphone gives (media_audio_capture.cpp:393-397, 467-470).
// `channelCount: 1` above is a wish: a microphone of two channels stays two with the processing off. Two channels at 64 kbps
// stop the Mac's encoder process at the start (it asks for its input twice for one packet, which Chromium's encoder ends
// at), and a rate other than 44.1 or 48 kHz is refused by one encoder or another. Such an input is mixed to one channel at
// 48 kHz here first; one that already is what the encoders take goes to the recorder untouched.
const recordedRates = [44100, 48000]
// Sound worked on and never heard: its clock is its own, not the speakers' (measured 12-25: with the Mac's output stuck, a
// context tied to it stood at 0 s, and what it was to give was silence), and no speaker is opened for it.
export const unheardContext = (options: AudioContextOptions = {}): AudioContext => new AudioContext({ ...options, sinkId: { type: 'none' } } as AudioContextOptions)
function oneChannel(input: MediaStream): { stream: MediaStream; close: (() => void) | null } {
  const { channelCount = 1, sampleRate = 48000 } = input.getAudioTracks()[0]?.getSettings() ?? {}
  if (channelCount === 1 && recordedRates.includes(sampleRate)) return { stream: input, close: null }
  const context = unheardContext({ sampleRate: 48000 }), output = new MediaStreamAudioDestinationNode(context, { channelCount: 1 })
  context.createMediaStreamSource(input).connect(output)
  return { stream: new MediaStream([...input.getVideoTracks(), ...output.stream.getAudioTracks()]), close: () => { void context.close().catch(() => {}) } }
}
// 64 kbps first. Chromium's AAC encoder may refuse a bitrate for some inputs (EncodingError right after start): a recorder
// that fails before it gave any data starts again once with the encoder's own choice. The rate the input took and the
// bitrate the recorder took go to the voice log (`recording-format`), nothing else. `extra`: the round video's picture bitrate
// (review 11-30 19:3x ②), kept on both tries.
export function startVoiceRecorder(input: MediaStream, mime: string, on: VoiceRecorderHooks, timeslice = 1000, extra: Omit<MediaRecorderOptions, 'mimeType' | 'audioBitsPerSecond'> = {}): void {
  const voice = oneChannel(input)
  let current: MediaRecorder | null = null
  const begin = (bitrate: boolean): void => {
    let recorder: MediaRecorder
    try { recorder = bitrate ? new MediaRecorder(voice.stream, { mimeType: mime, ...extra, audioBitsPerSecond: voiceBitsPerSecond }) : new MediaRecorder(voice.stream, { mimeType: mime, ...extra }) }
    catch (reason) { if (!bitrate) throw reason; on.step('bitrate-refused'); begin(false); return }
    let gave = false
    current = recorder
    // Open as long as the recorder that is used: a refused one stops while the next already runs.
    if (voice.close) recorder.addEventListener('stop', () => { if (recorder === current) voice.close?.() }, { once: true })
    recorder.ondataavailable = event => { if (event.data.size) gave = true; on.data(event) }
    recorder.onerror = () => {
      if (bitrate && !gave) {
        recorder.ondataavailable = null; recorder.onerror = null; current = null
        try { if (recorder.state !== 'inactive') recorder.stop() } catch { /* already stopped by its error */ }
        on.step('bitrate-refused'); begin(false); return
      }
      on.error()
    }
    on.use(recorder)
    recorder.start(timeslice)
    const rate = input.getAudioTracks()[0]?.getSettings().sampleRate ?? 0
    on.step('recording-format', `${Math.round(rate)}Hz ${Math.round(recorder.audioBitsPerSecond || 0)}bps`)
  }
  if (voice.close) on.step('one-channel')
  try { begin(true) } catch (reason) { voice.close?.(); throw reason }
}
