import { randomUUID } from 'node:crypto'
import { backgroundImageInfo } from '../../shared/background-photo-bytes'
import { maxVideoFrameBytes, type MediaRequest, videoFrameEdge } from '../../shared/media'
import { maxReceivedMediaBytes } from '../../shared/media-limits'
import type { MediaCache } from '../accounts/media-cache'
import type { ReadCredentials } from '../network/firestore-rpc'
import { storageRange } from './download-media'
import type { MediaResource } from './media-document'
import { partBytes, type RangeFetch, RangedVideo } from './ranged-video'
import { rangeResponse } from './range-response'

// #613 (the user 12-23: «다른 사진이나 영상들도 다 뿌옇게», «휴대폰에서는 잘 보인다»): a phone sends a 160 px picture with its video, which a bubble
// can only draw blurred, and nothing sharper came until the video was opened. iOS takes the first frame out of the video
// itself (MorseVideoFrameExtractor.swift) and keeps it; tdesktop plays the video there, silent, which this app does not.
//
// So does this, for a round video too: the window draws the first frame (history/video-frame.ts) from a video read in pieces, and it is kept in the
// account's encrypted cache beside the video. Only what the frame needs is read — the first piece and the one that holds
// the index, 1 MiB each — and those are kept, so opening the video later does not read them again. With the chat's
// automatic download off, or under what those pieces cost, nothing is read; a frame kept before is still drawn.
export const frameCost = 2 * partBytes
export const framePath = (path: string): string => `${path}#frame`
const openMs = 20_000
// dropped: a read of it failed on the line, so a frame that could not be drawn says nothing about the video.
interface Opened { path: string; dropped: boolean; ranged: RangedVideo | null; whole: Buffer | null; mime: string; timer: ReturnType<typeof setTimeout> | undefined }
export class VideoFrames {
  private readonly opened = new Map<string, Opened>()
  // Videos this device could not draw, this run.
  private readonly none = new Set<string>()
  private closed = false
  constructor(private readonly credentials: ReadCredentials, private readonly resolve: (chatId: string, request: MediaRequest) => MediaResource | null,
    private readonly cache: Pick<MediaCache, 'read' | 'write' | 'delete'>, private readonly range = (path: string, shared?: MediaResource['shared']): RangeFetch => storageRange(credentials, path, undefined, shared)) {}

  // The frame kept, else where the window can draw it from, else nothing. `left`: its bubble went off the screen meanwhile.
  async ask(chatId: string, request: MediaRequest, limit: number, left?: AbortSignal): Promise<{ frame: string } | { token: string; at: number } | null> {
    const find = (): string | null => { const each = this.closed ? null : this.resolve(chatId, request); return each?.path && /^(chat_videos|inquiry_videos)\//.test(each.path) && each.summary.kind === 'video' && each.summary.available && !each.summary.blind ? each.path : null }
    const path = find()
    if (!path) return null
    const kept = await this.cache.read(framePath(path), maxVideoFrameBytes)
    if (kept) return find() === path ? { frame: kept.toString('base64') } : null
    if (limit < frameCost || left?.aborted || this.none.has(path)) return null
    const current = (): void => { if (find() !== path) throw new Error('Video changed') }
    const whole = await this.cache.read(path, maxReceivedMediaBytes)
    const token = randomUUID(), video: Opened = { path, dropped: false, ranged: null, whole, mime: 'video/mp4', timer: undefined }
    let ranged: RangedVideo | null = null
    if (!whole) {
      const read = this.range(path, this.resolve(chatId, request)?.shared)
      ranged = new RangedVideo(this.credentials, path, async (start, end, signal) => {
        try { return await read(start, end, signal) } catch (error) { video.dropped = true; throw error }
      }, this.cache, current)
      ranged.readAhead = 0
      const reading = ranged, stop = (): void => reading.close()
      left?.addEventListener('abort', stop, { once: true })
      try { if (await ranged.start() !== 'stream') { ranged.close(); if (!left?.aborted) this.none.add(path); return null } }
      catch { ranged.close(); return null }
      finally { left?.removeEventListener('abort', stop) }
    }
    if (find() !== path || left?.aborted) { ranged?.close(); whole?.fill(0); return null }
    video.ranged = ranged; video.mime = ranged?.mime ?? (whole!.toString('latin1', 8, 12) === 'qt  ' ? 'video/quicktime' : 'video/mp4')
    video.timer = setTimeout(() => this.drop(token), openMs)
    this.opened.set(token, video)
    // iOS takes the picture a tenth of the way in (generateThumbnailJPEG); so does this while that is in the piece already read.
    return { token, at: ranged ? Math.min(.1, partBytes / ranged.total * .8) : .1 }
  }
  // What the window drew: null when it stopped (the bubble left the screen), empty when it could not.
  keep(token: string, bytes: Uint8Array | null): string | null {
    const video = this.opened.get(token), path = video?.path
    this.drop(token)
    if (!path || !bytes || (!bytes.length && video.dropped)) return null
    const frame = Buffer.from(bytes)
    try {
      const info = backgroundImageInfo(frame)
      if (info.type !== 'image/jpeg' || Math.max(info.width, info.height) > videoFrameEdge || frame.length > maxVideoFrameBytes) throw new Error('Not a frame')
    } catch { this.none.add(path); return null }
    this.cache.write(framePath(path), frame, 'video')
    return frame.toString('base64')
  }
  response(token: string, request: Request): Response {
    const video = this.opened.get(token)
    if (!video || this.closed || !['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 403 })
    return video.whole ? rangeResponse(video.whole, video.mime, request) : video.ranged!.response(request)
  }
  private drop(token: string): void {
    const video = this.opened.get(token)
    if (!video) return
    this.opened.delete(token); clearTimeout(video.timer); video.ranged?.close(); video.whole?.fill(0)
  }
  clear(): void { for (const token of [...this.opened.keys()]) this.drop(token) }
  close(): void { this.closed = true; this.clear() }
}
