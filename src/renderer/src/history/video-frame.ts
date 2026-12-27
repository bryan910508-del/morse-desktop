import { type RefObject, useEffect, useRef, useState } from 'react'
import { maxVideoFrameBytes, type MediaRequest, videoFrameEdge } from '../../../shared/media'
import { bubbleSlack, coverEdge } from '../../../shared/photo-sizes'
import { useDesktopEvent } from '../app/store'
import { useVideoShown } from './video-shown'

// Whether the picture that came with a video (`thumb`, its size) would be drawn larger than it is where it stands, by the measure a photo's copy is
// chosen with (photo-sizes.ts), while the video (`own`, where the message says it) has more to give. A phone sends 160 px and Desktop 320; a bubble takes 840 on a 2x screen (12-24:
// a video sent from Desktop was drawn at half of its place's pixels, sharp by the 240 px rule and so never replaced).
export function thumbFallsShort(place: { width: number; height: number }, thumb: { width: number; height: number }, own: { width?: number; height?: number } | undefined, scale: number): boolean {
  const have = Math.max(thumb.width, thumb.height); if (!(have > 0)) return false
  const film = Math.max(own?.width ?? 0, own?.height ?? 0)
  return coverEdge(place.width, place.height, thumb.width / thumb.height, scale) > have * bubbleSlack && !(film > 0 && film <= have * bubbleSlack)
}
// #613: the first frame of a video whose own small picture is too small to draw sharp (video-frames.ts). `read` false: only one
// kept before. One video at a time, so a chat of them does not hold up what is pressed.
let line: Promise<unknown> = Promise.resolve()
export function videoFrame(accountUid: string, chatId: string, request: MediaRequest, read: boolean, signal: AbortSignal): Promise<string | null> {
  const ask = async (): Promise<string | null> => {
    if (signal.aborted) return null
    // Gone from the screen while main reads it: that reading stops, and the line behind it goes on.
    const cancel = (): void => { void window.morse.cancelVideoFrame(accountUid, request.requestId).catch(() => {}) }
    signal.addEventListener('abort', cancel, { once: true })
    const answer = await window.morse.videoFrame(accountUid, chatId, request, read).finally(() => signal.removeEventListener('abort', cancel))
    if (!answer) return null
    if ('frame' in answer) return answer.frame
    if (signal.aborted) return window.morse.keepVideoFrame(accountUid, answer.token, null)
    const bytes = await drawFrame(`morse://app/__video-frame/${answer.token}`, answer.at, signal).catch(error => error instanceof VideoFrameStopped ? null : new Uint8Array())
    return window.morse.keepVideoFrame(accountUid, answer.token, bytes)
  }
  if (!read) return ask()
  const task = line.then(ask)
  line = task.catch(() => {})
  return task
}

// A bubble's frame (a data address), empty until there is one: one kept before at once, else taken out of the video while the bubble
// is on screen (`reads`).
export function useVideoFrame(place: RefObject<Element | null>, accountUid: string, chatId: string, message: { id: string; version: string }, index: number, small: boolean, reads: boolean): string {
  const [frame, setFrame] = useState(''), stop = useRef<AbortController | null>(null), wanted = small && !frame
  const ask = (read: boolean, signal: AbortSignal): void => {
    void videoFrame(accountUid, chatId, { requestId: crypto.randomUUID(), messageId: message.id, version: message.version, index }, read, signal)
      .then(next => { if (next && !signal.aborted) setFrame(next) }).catch(() => {})
  }
  // One asked for while the screen was locked was refused: asked for again when the lock lifts, as a photo is.
  const [lifted, setLifted] = useState(0)
  useDesktopEvent(event => { if (event.type === 'background-photo-availability' && event.available) setLifted(times => times + 1) })
  useEffect(() => {
    if (!wanted) return
    const kept = new AbortController(); ask(false, kept.signal)
    return () => kept.abort()
  }, [wanted, lifted, accountUid, chatId, message.id, message.version, index])
  useVideoShown(place, wanted && reads, shown => {
    stop.current?.abort(); stop.current = shown ? new AbortController() : null
    if (stop.current) ask(true, stop.current.signal)
  }, `${accountUid}/${chatId}/${message.id}/${message.version}/${index}/${lifted}`)
  return frame && `data:image/jpeg;base64,${frame}`
}

export function frameSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, videoFrameEdge / Math.max(width, height, 1))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}
// The bubble left the screen, or the line is too slow for now: it is asked again when it is shown again.
class VideoFrameStopped extends Error {}
async function drawFrame(url: string, at: number, signal: AbortSignal): Promise<Uint8Array> {
  const video = document.createElement('video')
  video.muted = true; video.playsInline = true; video.preload = 'metadata'
  try {
    await new Promise<void>((done, fail) => {
      const stop = (): void => fail(new VideoFrameStopped()), timer = setTimeout(stop, 15_000)
      signal.addEventListener('abort', stop, { once: true })
      const ready = (): void => { clearTimeout(timer); done() }
      video.onloadeddata = () => {
        const time = Number.isFinite(video.duration) ? video.duration * at : 0
        if (time < .05) ready(); else { video.onseeked = ready; video.currentTime = time }
      }
      video.onerror = () => { clearTimeout(timer); fail(new Error('Video not drawn')) }
      video.src = url
    })
    const { width, height } = frameSize(video.videoWidth, video.videoHeight), canvas = document.createElement('canvas')
    canvas.width = width; canvas.height = height
    canvas.getContext('2d')!.drawImage(video, 0, 0, width, height)
    for (const quality of [.85, .7, .5]) {
      const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', quality))
      if (blob && blob.size <= maxVideoFrameBytes) return new Uint8Array(await blob.arrayBuffer())
    }
    throw new Error('Video frame too large')
  } finally { video.removeAttribute('src'); video.load() }
}
