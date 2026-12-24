import { nativeImage } from 'electron'
import { fileThumbOk } from '../../shared/media-metadata'

// #539 (contracts/539-file-thumb.md, «iOS 1.0.34 수치»): a file sent as a file goes with a small JPEG of itself in thumbData,
// which the other side draws in the file's tile before it is fetched. Telegram's server makes a document's thumbnail; here,
// as on iOS and Android, the sending app makes it — the only way for a room the server cannot read. The picture is the one
// the system shows for the file (QuickLook on a Mac, the shell's thumbnail on Windows): a photo, a video's first frame, a
// PDF's first page. Long side 320; JPEG from quality 50 down by 10 until its base64 fits 40,000 characters; otherwise none.
export const maxSentFileThumbChars = 40_000
// Review 12-22 23:5x ⑤: how long the system's thumbnail is waited for; past that the file goes without a picture.
export const fileThumbWaitMs = 2500
const thumbSide = 320
const kinds = /\.(jpe?g|png|heic|heif|gif|webp|mp4|mov|m4v|pdf)$/i

interface Picture { isEmpty(): boolean; getSize(): { width: number; height: number }; resize(options: { width?: number; height?: number; quality?: 'good' }): Picture; toJPEG(quality: number): Buffer }
export type ThumbnailOf = (path: string, size: { width: number; height: number }) => Promise<Picture>
const systemThumbnail: ThumbnailOf = (path, size) => nativeImage.createThumbnailFromPath(path, size) as Promise<Picture>

// '' when the file is not a kind that has one, the system cannot draw it, or no quality fits; the file goes without.
export async function fileThumbnail(path: string, thumbnailOf: ThumbnailOf = systemThumbnail): Promise<string> {
  if (!kinds.test(path)) return ''
  try {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), fileThumbWaitMs) })
    const drawn = await Promise.race([thumbnailOf(path, { width: thumbSide, height: thumbSide }), late]).finally(() => clearTimeout(timer))
    if (!drawn || drawn.isEmpty()) return ''
    const { width, height } = drawn.getSize()
    if (!width || !height) return ''
    const image = width > thumbSide || height > thumbSide ? drawn.resize({ ...(width >= height ? { width: thumbSide } : { height: thumbSide }), quality: 'good' }) : drawn
    for (let quality = 50; quality >= 10; quality -= 10) {
      const text = image.toJPEG(quality).toString('base64')
      if (text.length <= maxSentFileThumbChars) return fileThumbOk(text) ? text : ''
    }
  } catch { /* The system could not draw this file: it goes without a picture. */ }
  return ''
}
