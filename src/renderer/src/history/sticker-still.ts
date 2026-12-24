import { desktop } from '../app/store'
import { maxStickerStillBytes, stickerPackItemURL, type StickerPack, type StickerPackItem } from '../../../shared/sticker-packs'
import { stickerSidePx } from '../../../shared/stickers'

// #369 §6 (contracts/sticker-outline-369-draft.md, review 12-21 01:1x): the first frame of an mp4 sticker as a PNG, 512 on its longer side — the server makes
// the pack's small picture from it, decoding no video itself. A frame all black gives way to a later one. Null when there is none to give.
export async function stickerStill(url: string): Promise<Uint8Array | null> {
  const video = document.createElement('video')
  video.muted = true; video.preload = 'auto'; video.src = url
  const until = (name: 'loadeddata' | 'seeked'): Promise<void> => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('still')), 15000), done = (act: () => void) => () => { clearTimeout(timer); act() }
    video.addEventListener(name, done(resolve), { once: true }); video.addEventListener('error', done(() => reject(new Error('still'))), { once: true })
  })
  try {
    await until('loadeddata')
    const scale = stickerSidePx / Math.max(video.videoWidth, video.videoHeight)
    if (!Number.isFinite(scale)) return null
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(video.videoWidth * scale)), Math.max(1, Math.round(video.videoHeight * scale))), context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) return null
    for (const at of [0, 0.1, 0.5, 1]) {
      if (at && !(video.duration > at)) break
      if (at) { const seeked = until('seeked'); video.currentTime = at; await seeked }
      context.drawImage(video, 0, 0, canvas.width, canvas.height)
      if (!allBlack(context.getImageData(0, 0, canvas.width, canvas.height).data)) break
    }
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
    return bytes.length <= maxStickerStillBytes ? bytes : null
  } finally { video.removeAttribute('src'); video.load() }
}
export function allBlack(pixels: Uint8ClampedArray): boolean {
  for (let i = 0; i < pixels.length; i += 4 * 61) if (pixels[i]! > 16 || pixels[i + 1]! > 16 || pixels[i + 2]! > 16) return false
  return true
}

// The older mp4 stickers of one's own packs: one at a time, each once while the app runs; a failure says nothing and is for the next run.
export class StillQueue {
  private readonly seen = new Set<string>()
  private last: Promise<void> = Promise.resolve()
  constructor(private readonly frame: (url: string) => Promise<Uint8Array | null>, private readonly send: (setId: string, itemId: string, still: Uint8Array) => Promise<void>) {}
  offer(setId: string, itemId: string): void {
    const key = `${setId}/${itemId}`
    if (this.seen.has(key)) return
    this.seen.add(key)
    this.last = this.last.then(async () => { const still = await this.frame(stickerPackItemURL(setId, itemId)); if (still) await this.send(setId, itemId, still) }).catch(() => {})
  }
  idle(): Promise<void> { return this.last }
}
const queues = new Map<string, StillQueue>()
// A sticker of a pack just drawn (StickerPackItemView): when the pack is this account's and has no small picture for it, its first frame goes.
export function offerStickerStill(pack: StickerPack, item: StickerPackItem): void {
  if (!item.needsStill || pack.ownerUid !== desktop.value?.activeAccountUid) return
  const uid = pack.ownerUid
  let queue = queues.get(uid)
  if (!queue) queues.set(uid, queue = new StillQueue(stickerStill, (setId, itemId, still) => window.morse.addStickerStill(uid, setId, itemId, still)))
  queue.offer(pack.id, item.id)
}
