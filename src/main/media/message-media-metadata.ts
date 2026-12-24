import { albumThumbs, fileThumbOk, mediaArrayFields, mediaMetadata, mediaNumberFields, maxThumbDataChars, type MediaMetadata } from '../../shared/media-metadata'
import type { FirestoreDocument } from '../network/firestore-values'

// Malformed optional metadata does not hide readable media. It prevents a
// forward from silently discarding or changing that media's semantic fields.
export function messageMediaMetadata(doc: FirestoreDocument, kind: string, count: number, circular: boolean): MediaMetadata | null {
  const raw: Record<string, unknown> = {}
  try {
    for (const key of mediaNumberFields) {
      const value = doc.fields[key]
      if (!value) continue
      const number = value.integerValue ?? value.doubleValue
      if (number === undefined || (typeof number !== 'string' && typeof number !== 'number') || (typeof number === 'string' && !/^\d+$/.test(number))) return null
      raw[key] = Number(number)
    }
    for (const key of mediaArrayFields) {
      const value = doc.fields[key]
      if (!value) continue
      const array = value.arrayValue as { values?: Record<string, unknown>[] } | undefined
      if (!array || (array.values !== undefined && !Array.isArray(array.values))) return null
      const values = array.values ?? []
      if (values.length > 1000) return null
      raw[key] = values.map(item => {
        const number = item.integerValue ?? item.doubleValue
        if (number === undefined || (typeof number !== 'number' && (typeof number !== 'string' || !/^\d+$/.test(number)))) throw new Error('Invalid numeric metadata')
        return Number(number)
      })
    }
    // A placeholder from another client may be anything; an unreadable one is simply left out so
    // the rest of the picture's information survives.
    const thumb = doc.fields.thumbData?.stringValue
    // #539: a file's is its picture before it is fetched, kept only when it is a whole JPEG.
    if (typeof thumb === 'string' && thumb && thumb.length <= maxThumbDataChars && /^[A-Za-z0-9+/]+={0,2}$/.test(thumb) && (kind !== 'file' || fileThumbOk(thumb))) raw.thumbData = thumb
    // B310ⓑ: an album's placeholders, read as leniently — a malformed list is left out and the photos keep the rest.
    const thumbs = (doc.fields.thumbDatas?.arrayValue as { values?: Record<string, unknown>[] } | undefined)?.values
    if (kind === 'image' && Array.isArray(thumbs)) {
      const list = albumThumbs(thumbs.map(item => typeof item.stringValue === 'string' ? item.stringValue : null), count)
      if (list) raw.thumbDatas = list
    }
    if (circular) raw.isCircleVideo = true
    return mediaMetadata(raw, kind, count)
  } catch { return null }
}

// B569 (contracts/B569-discussion-mirror-thumb.md §3): the copy of a channel post in its discussion room
// (chats/{room}/messages/chpost_{postId}, isSystem · type channelPost) carries the post's blur and size under the
// names a chat photo or video message uses — thumbData / thumbDatas, and mediaWidthPx · mediaHeightPx (one photo),
// videoWidthPx · videoHeightPx (one video) or imageWidthsPx · imageHeightsPx (several, in mediaKeys order). The card
// draws one picture, the post's first (its thumbnailUrl), so it keeps the first item's blur and size, as a one-photo
// message's: tdesktop draws a discussion group's copy of a post as the ordinary message it is — the photo media
// (history_item.cpp:388-405) in the same HistoryView::Photo as any other (data_media_types.cpp:1077-1081), so its
// stripped thumbnail comes first. Each part is read on its own: a malformed one is left out and the card keeps the
// rest; a copy written before the server carried them (or an old server) reads null, and the card stays as it was.
export function channelPostCardMetadata(doc: FirestoreDocument): MediaMetadata | null {
  const raw: Record<string, unknown> = {}
  const keys = (doc.fields.mediaKeys?.arrayValue as { values?: unknown[] } | undefined)?.values
  const items = Array.isArray(keys) && keys.length ? keys.length : 1
  const whole = (value: Record<string, unknown> | undefined): number | null => {
    const number = value?.integerValue ?? value?.doubleValue
    const parsed = typeof number === 'string' && /^\d+$/.test(number) ? Number(number) : typeof number === 'number' ? number : NaN
    return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 1_000_000 ? parsed : null
  }
  const wholes = (name: string): number[] | null => {
    const values = (doc.fields[name]?.arrayValue as { values?: Record<string, unknown>[] } | undefined)?.values
    if (!Array.isArray(values) || values.length !== items) return null
    const list = values.map(whole)
    return list.every((item): item is number => item !== null) ? list : null
  }
  const thumbs = (doc.fields.thumbDatas?.arrayValue as { values?: Record<string, unknown>[] } | undefined)?.values
  const album = Array.isArray(thumbs) ? albumThumbs(thumbs.map(item => typeof item.stringValue === 'string' ? item.stringValue : null), items) : null
  const single = doc.fields.thumbData?.stringValue
  const thumb = album?.[0] || (typeof single === 'string' ? single : '')
  if (thumb && thumb.length <= maxThumbDataChars && /^[A-Za-z0-9+/]+={0,2}$/.test(thumb)) raw.thumbData = thumb
  const pair = (width: string, height: string): [number, number] | null => {
    const w = whole(doc.fields[width] as Record<string, unknown> | undefined), h = whole(doc.fields[height] as Record<string, unknown> | undefined)
    return w && h ? [w, h] : null
  }
  const widths = items > 1 ? wholes('imageWidthsPx') : null, heights = items > 1 ? wholes('imageHeightsPx') : null
  const size = items > 1 ? (widths && heights ? [widths[0]!, heights[0]!] as [number, number] : null)
    : pair('mediaWidthPx', 'mediaHeightPx') ?? pair('videoWidthPx', 'videoHeightPx')
  if (size) { raw.mediaWidthPx = size[0]; raw.mediaHeightPx = size[1] }
  if (!Object.keys(raw).length) return null
  try { return mediaMetadata(raw, 'image', 1) } catch { return null }
}
