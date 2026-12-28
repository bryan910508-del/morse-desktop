import { postJPEG } from '../photos/jpeg-metadata'
import { madePostVideoEdge, maxPostPhotoEdge, maxPostVideoSeconds } from '../../../shared/channel-post-photo'
import { tr } from '../../../shared/i18n'
import { unheardContext } from '../history/voice-capture-format'

// #545 S3: a picked video made into what a channel post sends, as iOS makes it (ChannelPostComposeView.swift:239-283:
// AVAssetExportPreset1280x720, the picture at 0.1 s as JPEG 0.7) — its long side at most 1280, a minute at most, about
// 2.5 Mbit/s, played once through the window's own encoder (MediaRecorder, as a round video is recorded) with its
// sound taken off the element and never played aloud. The picture is a post photo (#612: 1920 px). #612: only a video that
// cannot go as it was picked is made (originalPostVideo below).
export const postVideoBitrate = 2_500_000
// Review 12-22 23:5x ⑥: H.264 + AAC only — a bare «video/mp4» may record VP9 and Opus, which main refuses.
const types = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2']
// #545 S4 (review 22:1x «(가)»): a video over a minute is sent as the minute its owner drags a window to — iOS's trim
// in the picker (videoMaximumDuration 60), Android's start/end edit (ChannelPostFiles.prepareVideo: ≤ 60 000 ms).
export const postVideoWindow = (duration: number): boolean => duration > maxPostVideoSeconds + .5
export function postVideoStart(start: number, duration: number): number {
  return Math.round(Math.max(0, Math.min(start, duration - maxPostVideoSeconds)) * 10) / 10
}
export const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
export interface MadePostVideo { video: Uint8Array; poster: Uint8Array; posterURL: string; duration: number; width: number; height: number }
// The size a video is sent at: fitted to the long side, both sides even as an H.264 encoder needs them.
export function postVideoFit(width: number, height: number, edge = madePostVideoEdge): { width: number; height: number } {
  const ratio = Math.min(1, edge / Math.max(width, height))
  const even = (side: number) => Math.max(2, Math.round(side * ratio / 2) * 2)
  return { width: even(width), height: even(height) }
}
const once = (target: EventTarget, name: string, signal: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
  const done = () => { target.removeEventListener(name, done); target.removeEventListener('error', failed); signal.removeEventListener('abort', aborted); resolve() }
  const failed = () => { target.removeEventListener(name, done); signal.removeEventListener('abort', aborted); reject(new Error(tr('이 영상을 읽지 못했습니다. 다른 영상을 선택해 주세요.'))) }
  const aborted = () => { target.removeEventListener(name, done); target.removeEventListener('error', failed); reject(signal.reason) }
  target.addEventListener(name, done, { once: true }); target.addEventListener('error', failed, { once: true }); signal.addEventListener('abort', aborted, { once: true })
})

// The address of a picture made here — the post box's, a new group's photo: the window draws no blob: address (index.html img-src).
export const pictureURL = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error(tr('영상 썸네일을 만들지 못했습니다.')))
  reader.readAsDataURL(blob)
})

function element(url: string): HTMLVideoElement {
  const video = document.createElement('video')
  video.preload = 'auto'; video.playsInline = true; video.muted = true; video.src = url
  return video
}
const unload = (video: HTMLVideoElement): void => { video.pause(); video.removeAttribute('src'); video.load() }
// What a picked video is, before anything is made of it: its length and size.
export async function probePostVideo(url: string, signal: AbortSignal): Promise<{ duration: number; width: number; height: number }> {
  const video = element(url)
  try {
    await once(video, 'loadedmetadata', signal)
    if (!Number.isFinite(video.duration) || video.duration <= 0 || !video.videoWidth || !video.videoHeight) throw new Error(tr('이 영상을 읽지 못했습니다. 다른 영상을 선택해 주세요.'))
    return { duration: video.duration, width: video.videoWidth, height: video.videoHeight }
  } finally { unload(video) }
}
// The frame at a time, fitted to a post photo's side, as a JPEG blob.
async function frameAt(video: HTMLVideoElement, time: number, signal: AbortSignal): Promise<Blob> {
  video.currentTime = time; await once(video, 'seeked', signal)
  const still = postVideoFit(video.videoWidth, video.videoHeight, maxPostPhotoEdge), canvas = document.createElement('canvas')
  canvas.width = still.width; canvas.height = still.height
  canvas.getContext('2d')!.drawImage(video, 0, 0, still.width, still.height)
  return postJPEG(quality => new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => { if (blob) resolve(blob); else reject(new Error(tr('영상 썸네일을 만들지 못했습니다.'))) }, 'image/jpeg', quality)))
}
// The window's first frame, for the page while its minute is being chosen.
export async function postVideoFrame(url: string, time: number, signal: AbortSignal): Promise<string> {
  const video = element(url)
  try { await once(video, 'loadedmetadata', signal); return await pictureURL(await frameAt(video, Math.min(time + .1, video.duration), signal)) }
  finally { unload(video) }
}

// #612: a video that goes as it was picked (main read and checked it): only its picture is made, 0.1 s in as below.
export async function originalPostVideo(url: string, bytes: Uint8Array, signal: AbortSignal): Promise<MadePostVideo> {
  const video = element(url)
  try {
    await once(video, 'loadedmetadata', signal)
    const poster = await frameAt(video, Math.min(.1, video.duration / 2), signal)
    return { video: bytes, poster: new Uint8Array(await poster.arrayBuffer()), posterURL: await pictureURL(poster), duration: video.duration, width: video.videoWidth, height: video.videoHeight }
  } finally { unload(video) }
}

export async function makePostVideo(url: string, onProgress: (part: number) => void, signal: AbortSignal, from = 0): Promise<MadePostVideo> {
  const mimeType = typeof MediaRecorder === 'undefined' ? undefined : types.find(type => MediaRecorder.isTypeSupported(type))
  if (!mimeType) throw new Error(tr('이 컴퓨터에서는 영상을 MP4로 만들 수 없습니다.'))
  const video = element(url)
  video.muted = false
  let context: AudioContext | null = null, recorder: MediaRecorder | null = null, stream: MediaStream | null = null, cleanup = (): void => {}
  const stop = (): void => {
    cleanup()
    if (recorder && recorder.state !== 'inactive') { recorder.ondataavailable = null; recorder.onstop = null; recorder.stop() }
    stream?.getTracks().forEach(track => track.stop()); void context?.close().catch(() => {})
    unload(video)
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    await once(video, 'loadedmetadata', signal)
    const duration = video.duration
    if (!Number.isFinite(duration) || duration <= 0 || !video.videoWidth || !video.videoHeight) throw new Error(tr('이 영상을 읽지 못했습니다. 다른 영상을 선택해 주세요.'))
    // The minute sent: from the chosen start, a minute at most.
    const start = postVideoWindow(duration) ? postVideoStart(from, duration) : 0, end = Math.min(duration, start + maxPostVideoSeconds), length = end - start
    // The picture: the frame 0.1 s in, as iOS takes it.
    const posterBlob = await frameAt(video, Math.min(start + .1, start + length / 2), signal)
    // The video: played once from its start onto a canvas of the size it is sent at, its sound taken off the element.
    const size = postVideoFit(video.videoWidth, video.videoHeight), canvas = document.createElement('canvas')
    canvas.width = size.width; canvas.height = size.height
    const draw = canvas.getContext('2d')!
    // At 48 kHz whatever the speakers run at: no encoder takes 96 kHz, and one at 16 kHz refuses this bitrate (voice-capture-format.ts).
    context = unheardContext({ sampleRate: 48000 })
    const sound = context.createMediaStreamDestination()
    context.createMediaElementSource(video).connect(sound)
    stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...sound.stream.getAudioTracks()])
    const chunks: Blob[] = []
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: postVideoBitrate, audioBitsPerSecond: 128_000 })
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
    video.currentTime = start; await once(video, 'seeked', signal)
    draw.drawImage(video, 0, 0, size.width, size.height)
    let finish: () => void = () => {}, over = false, asked = false
    const done = new Promise<void>(resolve => { finish = () => { over = true; resolve() } })
    const ask = (): void => { if (!asked && !over) { asked = true; video.requestVideoFrameCallback(frame) } }
    const frame = (): void => {
      asked = false
      if (signal.aborted || over) return
      draw.drawImage(video, 0, 0, size.width, size.height)
      onProgress(Math.min(1, (video.currentTime - start) / length))
      if (video.ended || video.currentTime >= end) { video.pause(); finish() } else ask()
    }
    video.addEventListener('ended', () => finish(), { once: true })
    // Review 12-22 23:5x ①: the minute also ends on the player's own clock — frame callbacks come with the window's frames.
    video.addEventListener('timeupdate', () => { if (video.currentTime >= end) { video.pause(); finish() } })
    // A covered or minimised window is hidden and its frame callbacks stop, while playback and the recorder would go on: the
    // picture would freeze and the recording run past the minute. Both wait while the window is hidden, and go on after.
    const away = (): void => {
      if (document.visibilityState === 'hidden') { video.pause(); if (recorder!.state === 'recording') recorder!.pause() }
      else if (!over) { if (recorder!.state === 'paused') recorder!.resume(); void video.play().catch(() => {}); ask() }
    }
    document.addEventListener('visibilitychange', away)
    cleanup = () => document.removeEventListener('visibilitychange', away)
    ask()
    // The recording begins with the picture moving, not while the player spins up (a still, silent opening otherwise).
    video.addEventListener('playing', () => { if (recorder!.state === 'inactive') recorder!.start(1000) }, { once: true })
    await context.resume(); await video.play()
    if (document.visibilityState === 'hidden') away()
    await Promise.race([done, once(video, 'error', signal).then(() => { throw new Error(tr('이 영상을 읽지 못했습니다. 다른 영상을 선택해 주세요.')) })])
    video.pause()
    const finished = new Promise<void>(resolve => { recorder!.onstop = () => resolve() })
    recorder.stop(); await finished
    if (signal.aborted) throw signal.reason
    onProgress(1)
    const bytes = new Uint8Array(await new Blob(chunks, { type: 'video/mp4' }).arrayBuffer()), poster = new Uint8Array(await posterBlob.arrayBuffer())
    return { video: bytes, poster, posterURL: await pictureURL(posterBlob), duration: length, width: size.width, height: size.height }
  } finally {
    signal.removeEventListener('abort', stop); stop()
  }
}
