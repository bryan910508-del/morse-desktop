// B364 (contracts/B364-photo-sizes.md §4-4 – §4-6): the server makes two smaller copies of a chat, inquiry or channel
// post photo next to the original — m (long side ≤ 320) and x (≤ 800), always JPEG, named after the original with an
// ASCII «@» mark — and the reader picks the smallest that covers the cell it draws, else the original. Telegram puts the
// sizes in the Photo object and the client picks one by its letter (tdesktop data_session.cpp:116-118
// «mbsa» / «ydxcwmbsa»; TA getClosestPhotoSizeWithSize, TI representationForDisplayAtSize); Morse finds them by name,
// so the message, its canonical form and talky-server stay as they are (§4-4).
export type PhotoSizeName = 'm' | 'x'
export const photoSizeEdges: Readonly<Record<PhotoSizeName, number>> = { m: 320, x: 800 }
// §4-5 4: a message this new may not have its copies yet (0.5–4 s, more on a cold start).
export const photoSizeFreshMs = 30_000
// §4-5 6: a copy the server answered «none» for is not asked again for this long (memory only).
export const photoSizeMissMs = 10 * 60_000
// §4-5 5: a grid cell may take a copy a little under its size (TI DirectMediaImageCache:333-336).
export const gridSlack = 1.2
// #619 S4: so may a photo in a bubble, by less: a phone's 3:4 portrait needs 840 on a 2x screen, and x is 800.
export const bubbleSlack = 1.1

// §4-6: only these folders get copies — the server's SOURCE list, kept the same here even where Desktop reads none of a
// folder (inquiry_media) — only these extensions; never a copy of a copy, nor the old 480 preview.
const folders = ['chat_media/', 'inquiry_files/', 'inquiry_media/', 'channel_posts/']
const extensions = new Set(['jpg', 'jpeg', 'png', 'webp'])

// The object name of a copy, or null when the server makes none for this original.
export function photoSizePath(path: string, size: PhotoSizeName): string | null {
  // #399: an object of the second bucket carries its bucket before its path (storage-place.ts); its copies are beside it.
  const own = path.replace(/^gs:\/\/[^/]+\//, '')
  if (!folders.some(folder => own.startsWith(folder))) return null
  const slash = path.lastIndexOf('/'), dot = path.lastIndexOf('.')
  if (dot <= slash + 1) return null
  const base = path.slice(0, dot), extension = path.slice(dot + 1).toLowerCase()
  if (!extensions.has(extension) || base.includes('@') || base.endsWith('_p480')) return null
  return `${base}@${size}.jpg`
}

export interface PhotoSizeFacts {
  path: string
  // The cell's long side in device pixels (CSS × devicePixelRatio, aspect-fill); 0 or less: the original.
  need: number
  grid?: boolean
  // A photo in a chat bubble (not the channel feed, whose pictures are never a step under their place).
  bubble?: boolean
  // The original's long side when the message says it (EXIF already applied by the sender), else null.
  longEdge: number | null
  createdAt: number | null
  // app_config/photo_sizes.since: messages before it have no copies. Null (not read, or no such document): none.
  since: number | null
  now: number
}

// §4-5: the smallest copy that covers the cell, or null for the original.
export function pickPhotoSize(facts: PhotoSizeFacts): PhotoSizeName | null {
  if (facts.since === null || facts.createdAt === null || facts.createdAt < facts.since) return null
  if (facts.now - facts.createdAt < photoSizeFreshMs) return null
  if (!(facts.need > 0)) return null
  const need = facts.need / (facts.grid ? gridSlack : facts.bubble ? bubbleSlack : 1)
  for (const size of ['m', 'x'] as const) {
    if (!photoSizePath(facts.path, size)) return null
    const edge = photoSizeEdges[size]
    // §4-5 3: an original this small has no such copy.
    if (facts.longEdge !== null && facts.longEdge <= edge) continue
    if (edge >= need) return size
  }
  return null
}

// The copies at least as large as `size`, then the original: what may stand in for it when already on this device
// (§4-5 7 «가진 것 먼저», tdesktop draws Large → Thumbnail → Small, history_view_photo.cpp:533-550).
export function photoSizesFrom(size: PhotoSizeName | null): (PhotoSizeName | null)[] {
  return size === 'm' ? ['m', 'x', null] : size === 'x' ? ['x', null] : [null]
}

// MorseChannelFeedPreviewAspect: the channel tab draws a post's picture between 3:4 and 1.91:1, full width, at most
// channelFeedMaxHeight CSS px high (channels.css .channel-home-post-image max-height — the same number).
export const channelFeedMaxHeight = 520
export function channelFeedAspect(width: number, height: number): number {
  return width > 0 && height > 0 ? Math.min(Math.max(width / height, 3 / 4), 1.91) : 1
}
// What the window says of the channel tab's feed: its width in CSS px and devicePixelRatio.
export interface ChannelFeedView { width: number; scale: number }
export function channelFeedView(value: unknown): ChannelFeedView | null {
  const view = value as Partial<ChannelFeedView> | null
  return view && typeof view.width === 'number' && typeof view.scale === 'number' && Number.isFinite(view.width) && Number.isFinite(view.scale) &&
    view.width >= 1 && view.width <= 8192 && view.scale >= 0.5 && view.scale <= 8 ? { width: view.width, scale: view.scale } : null
}
// The device pixels a feed picture of width × height must have to fill its place.
export function channelFeedNeed(view: ChannelFeedView, width: number, height: number): number {
  const cellHeight = Math.min(view.width / channelFeedAspect(width, height), channelFeedMaxHeight)
  return coverEdge(view.width, cellHeight, width > 0 && height > 0 ? width / height : null, view.scale)
}

// The long side a picture of ratio width/height must have to fill a cell of cssWidth × cssHeight (aspect-fill), in
// device pixels.
export function coverEdge(cssWidth: number, cssHeight: number, ratio: number | null, scale: number): number {
  if (!(cssWidth > 0) || !(cssHeight > 0) || !(scale > 0)) return 0
  if (!ratio || !(ratio > 0)) return Math.ceil(Math.max(cssWidth, cssHeight) * scale)
  const width = Math.max(cssWidth, cssHeight * ratio), height = width / ratio
  return Math.ceil(Math.max(width, height) * scale)
}
