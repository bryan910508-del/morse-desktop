import type { ChatMessage } from '../../../shared/model'
import { albumPlaceholder, inlineJpegSrc } from '../../../shared/media-metadata'

// #619 S18: the pictures the bubbles and the shared-media cells drew last, for the viewer to show at once under its ring until the original is
// here (tdesktop draws what it has of a photo and takes the Large when it comes, media_view_overlay_widget.cpp:6252-6256). An address of
// main's, which may have let the picture go since: one that does not load is forgotten and the small blurred one is drawn.
interface DrawnPicture { url: string; version: string; fit: number }
const drawn = new Map<string, DrawnPicture>(), mostDrawn = 60
export const pictureKey = (accountUid: string, chatId: string, messageId: string, index: number): string => JSON.stringify([accountUid, chatId, messageId, index])
export function pictureDrawn(key: string, url: string, version = '', fit = 0): void {
  drawn.delete(key); drawn.set(key, { url, version, fit })
  for (const oldest of drawn.keys()) { if (drawn.size <= mostDrawn) break; drawn.delete(oldest) }
}
export function pictureGone(key: string, url: string): void { if (drawn.get(key)?.url === url) drawn.delete(key) }
// #1195: the one of this very message, for a cell of the shared media opened again.
export function drawnPicture(key: string, version: string): DrawnPicture | null { const last = drawn.get(key); return last?.version === version ? last : null }
export function forgetDrawnPictures(): void { drawn.clear() }

export interface EarlyPicture { src: string; blurred: boolean; size: { width: number; height: number } | null }
export function earlyPicture(key: string, message: ChatMessage, index: number): EarlyPicture | null {
  const part = message.attachments?.find(item => item.index === index)
  if (!part || part.kind !== 'image' || part.blind || !part.available) return null
  const facts = message.mediaMetadata, width = facts?.imageWidthsPx?.[index] ?? (index === 0 ? facts?.mediaWidthPx : undefined), height = facts?.imageHeightsPx?.[index] ?? (index === 0 ? facts?.mediaHeightPx : undefined)
  const url = drawn.get(key)?.url, src = url ?? inlineJpegSrc(albumPlaceholder(facts, index))
  return src ? { src, blurred: !url, size: width && height ? { width, height } : null } : null
}
