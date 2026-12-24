// Review 11-30 19:3x ① (the user: «음질이 떨어진다»): what a voice message is recorded from and at — the chat's bar
// (voice-record.tsx) and the inquiry room's (inquiry-voice.tsx) alike. tdesktop records the raw input at 48 kHz
// (media_audio_capture.cpp:325-329, kCaptureFrequency = Player::kDefaultFrequency 48000, media_audio.h:62): so no rate is
// asked (the device's own, 48 kHz on most), and Chromium's call processing — echo cancellation, noise suppression, gain
// control, made for calls — is off. The file stays AAC in M4A: the three apps' players take only that (forward-media-format.ts).
export const voiceAudioConstraints: MediaTrackConstraints = { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false }
export const voiceBitsPerSecond = 64000
export interface VoiceRecorderHooks { use(recorder: MediaRecorder): void; data(event: BlobEvent): void; error(): void; step(step: string, detail?: string): void }
// 64 kbps first. Chromium's AAC encoder may refuse a bitrate for some inputs (EncodingError right after start): a recorder
// that fails before it gave any data starts again once with the encoder's own choice. The rate the input took and the
// bitrate the recorder took go to the voice log (`recording-format`), nothing else. `extra`: the round video's picture bitrate
// (review 11-30 19:3x ②), kept on both tries.
export function startVoiceRecorder(input: MediaStream, mime: string, on: VoiceRecorderHooks, timeslice = 1000, extra: Omit<MediaRecorderOptions, 'mimeType' | 'audioBitsPerSecond'> = {}): void {
  const begin = (bitrate: boolean): void => {
    let recorder: MediaRecorder
    try { recorder = bitrate ? new MediaRecorder(input, { mimeType: mime, ...extra, audioBitsPerSecond: voiceBitsPerSecond }) : new MediaRecorder(input, { mimeType: mime, ...extra }) }
    catch (reason) { if (!bitrate) throw reason; on.step('bitrate-refused'); begin(false); return }
    let gave = false
    recorder.ondataavailable = event => { if (event.data.size) gave = true; on.data(event) }
    recorder.onerror = () => {
      if (bitrate && !gave) {
        recorder.ondataavailable = null; recorder.onerror = null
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
  begin(true)
}
