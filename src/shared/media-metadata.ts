import { object } from './validation'
import { tr } from './i18n'

export interface MediaMetadata {
  videoDuration?: number
  videoWidthPx?: number
  videoHeightPx?: number
  mediaWidthPx?: number
  mediaHeightPx?: number
  voiceDuration?: number
  imageWidthsPx?: number[]
  imageHeightsPx?: number[]
  voiceWaveform?: number[]
  isCircleVideo?: true
  // Telegram's stripped placeholder: a tiny JPEG in base64, shown blurred before the picture itself.
  thumbData?: string
  // B310ⓑ (contracts/B310b-album-per-photo-thumbs.md): an album's placeholder for each photo, in mediaKeys order, ""
  // where none was made; thumbData stays the first photo's for apps that know only it. Telegram gives every photo of
  // an album its own stripped thumbnail (each is its own message under one grouped_id).
  thumbDatas?: string[]
}
// A placeholder travels as the server keeps it (canonical message strings up to 100,000 characters).
// iOS sends a 160px JPEG for every video, which runs past 20,000 characters for a busy frame.
export const maxThumbDataChars = 100_000
// The server's bound for one entry of thumbDatas (morse-message-authority.js albumThumbs).
export const maxAlbumThumbChars = 16_384
const base64 = /^[A-Za-z0-9+/]+={0,2}$/
// Review 12-22 23:5x (Android's review: a 75 KB progressive JPEG of 5,200 × 5,200 in a received thumbData brought the app
// down each time its room opened): a placeholder's JPEG says its size in its frame header, and the decoder makes a bitmap of
// that size whatever the bytes are. One is drawn only when its frame is at most 4096 on a side and 4 MP.
export const maxInlineJpegSide = 4096, maxInlineJpegPixels = 4_000_000
export function inlineJpegFits(value: string): boolean {
  let bytes: string
  try { bytes = atob(value) } catch { return false }
  if (bytes.charCodeAt(0) !== 0xff || bytes.charCodeAt(1) !== 0xd8) return false
  for (let at = 2; at + 4 <= bytes.length;) {
    // Bytes between segments are skipped to the next marker, as libjpeg does (next_marker), so none can hide a frame.
    if (bytes.charCodeAt(at) !== 0xff) { at++; continue }
    let marker = bytes.charCodeAt(at + 1)
    while (marker === 0xff && at + 2 < bytes.length) { at++; marker = bytes.charCodeAt(at + 1) }
    // Markers with no length: TEM and the restart markers.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue }
    // The image's data or its end before any frame: no size to trust.
    if (marker === 0xda || marker === 0xd9) return false
    const length = bytes.charCodeAt(at + 2) << 8 | bytes.charCodeAt(at + 3)
    if (length < 2 || at + 2 + length > bytes.length) return false
    // A frame header (SOF0–3, 5–7, 9–11, 13–15): precision, height, width.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (length < 7) return false
      const height = bytes.charCodeAt(at + 5) << 8 | bytes.charCodeAt(at + 6), width = bytes.charCodeAt(at + 7) << 8 | bytes.charCodeAt(at + 8)
      return width > 0 && height > 0 && width <= maxInlineJpegSide && height <= maxInlineJpegSide && width * height <= maxInlineJpegPixels
    }
    at += 2 + length
  }
  return false
}
// Where a placeholder is drawn: its data address, or "" when it is not a JPEG of a size that may be decoded. Every draw of a
// received or carried placeholder goes through this — the decode is where the size costs, whichever way the bytes came.
const drawable = new Map<string, string>()
export function inlineJpegSrc(value: string | null | undefined): string {
  if (!value) return ''
  const known = drawable.get(value)
  if (known !== undefined) return known
  const raw = value.startsWith('data:image/jpeg;base64,') ? value.slice(23) : value
  const src = raw.length <= maxThumbDataChars && base64.test(raw) && inlineJpegFits(raw) ? `data:image/jpeg;base64,${raw}` : ''
  if (drawable.size >= 512) drawable.clear()
  drawable.set(value, src)
  return src
}
// #539 (contracts/539-file-thumb.md): a file's picture is drawn only when it is a whole JPEG — base64 within the bound
// that opens with FFD8 and ends with FFD9; anything else is left out and the file keeps its round button.
export function fileThumbOk(value: unknown): value is string {
  if (typeof value !== 'string' || value.length < 8 || value.length > maxThumbDataChars || value.length % 4 || !base64.test(value)) return false
  try {
    const head = atob(value.slice(0, 4)), tail = atob(value.slice(-8))
    return head.charCodeAt(0) === 0xff && head.charCodeAt(1) === 0xd8 && tail.charCodeAt(tail.length - 2) === 0xff && tail.charCodeAt(tail.length - 1) === 0xd9
  } catch { return false }
}
// An album's thumbDatas as the server keeps it: no more entries than photos, each "" or a placeholder within the bound.
export function albumThumbs(value: unknown, count: number): string[] | null {
  if (!Array.isArray(value) || value.length > count || count > 10) return null
  return value.every(item => typeof item === 'string' && item.length <= maxAlbumThumbChars && (item === '' || base64.test(item))) ? [...value] as string[] : null
}
export const mediaNumberFields = ['videoDuration', 'videoWidthPx', 'videoHeightPx', 'mediaWidthPx', 'mediaHeightPx', 'voiceDuration'] as const
export const mediaArrayFields = ['imageWidthsPx', 'imageHeightsPx', 'voiceWaveform'] as const
// B310ⓑ: the placeholder an album's tile i is drawn with before its photo is here — its own, else the first photo's
// thumbData for the first tile, else none (the tile is filled and fetched as before).
export function albumPlaceholder(metadata: MediaMetadata | null | undefined, index: number): string {
  return metadata?.thumbDatas?.[index] || (index === 0 ? metadata?.thumbData ?? '' : '')
}
export function mediaMetadata(raw: unknown, kind: string, count: number): MediaMetadata {
  const value = object(raw), result: MediaMetadata = {}
  const allowed = new Set<string>(kind === 'voice' ? ['voiceDuration', 'voiceWaveform'] : kind === 'image' ?
    ['mediaWidthPx', 'mediaHeightPx', 'imageWidthsPx', 'imageHeightsPx', 'thumbData', 'thumbDatas'] : kind === 'video' || kind === 'sticker' ?
      ['videoDuration', 'videoWidthPx', 'videoHeightPx', 'mediaWidthPx', 'mediaHeightPx', 'thumbData', ...(kind === 'video' ? ['isCircleVideo'] : [])] : kind === 'file' ? ['thumbData'] : [])
  if (Object.keys(value).some(key => !allowed.has(key))) throw new Error(tr('첨부 정보의 종류가 맞지 않습니다.'))
  for (const key of mediaNumberFields) {
    const number = value[key]
    if (number === undefined) continue
    if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < (key.endsWith('Duration') ? 0 : 1)) throw new Error(tr('첨부 길이 또는 크기 정보를 확인할 수 없습니다.'))
    result[key] = number
  }
  for (const key of mediaArrayFields) {
    const array = value[key]
    if (array === undefined) continue
    if (!Array.isArray(array) || array.length > 1000 || (key !== 'voiceWaveform' && array.length !== count) ||
        array.some(number => typeof number !== 'number' || !Number.isFinite(number) || (key === 'voiceWaveform' ? number < 0 || number > 1 : !Number.isSafeInteger(number) || number < 1))) throw new Error(tr('첨부 파형 또는 사진 순서 정보를 확인할 수 없습니다.'))
    result[key] = [...array]
  }
  if (value.isCircleVideo !== undefined) {
    if (value.isCircleVideo !== true || !result.videoWidthPx || result.videoWidthPx !== result.videoHeightPx) throw new Error(tr('영상 메시지의 정사각형 크기 정보를 확인할 수 없습니다.'))
    result.isCircleVideo = true
  }
  if (value.thumbData !== undefined) {
    const thumb = value.thumbData
    if (typeof thumb !== 'string' || !thumb || thumb.length > maxThumbDataChars || !/^[A-Za-z0-9+/]+={0,2}$/.test(thumb) || (kind === 'file' && !fileThumbOk(thumb))) throw new Error(tr('사진 미리보기 정보를 확인할 수 없습니다.'))
    result.thumbData = thumb
  }
  if (value.thumbDatas !== undefined) {
    const thumbs = albumThumbs(value.thumbDatas, count)
    if (!thumbs) throw new Error(tr('사진 미리보기 정보를 확인할 수 없습니다.'))
    result.thumbDatas = thumbs
  }
  return result
}
