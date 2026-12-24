import type { StickerKind } from './stickers'

// iOS MorseStickerSet (MorseStickerSets.swift): a sticker set is a Firestore document stickerSets/{setId}
// with the creator, a title and up to 120 stickers, each named by the SHA-256 of its bytes and stored at
// Storage sticker_sets/{setId}/{sha256}.{png|gif|mp4}. A received sticker finds its set through
// stickerIndex/{sha256}; the account's installed sets are users/{uid}/stickerSets/{setId}.
// Telegram: StickerPackCollectionInfo + StickerPackItem, opened by StickerPackScreen.
// #369 (contracts/sticker-outline-369-draft.md §3-6): `outline` and `thumb` are the server's, read from the pack's
// thumbs.{sha} once checked (validStickerOutline · validStickerThumbPath); a pack it has not filled has neither. An mp4 has only a thumb,
// made from the first frame its pack's owner sends (§6); `needsStill` is one that has neither its slot nor the mark that a frame went up.
export interface StickerPackItem { id: string; kind: StickerKind; path: string; emoji: string; bytes: number; outline?: string; thumb?: string; needsStill?: true }
export interface StickerPack { id: string; ownerUid: string; title: string; items: StickerPackItem[] }
export interface StickerPackSnapshot {
  status: 'loading' | 'ready' | 'none' | 'error'
  pack: StickerPack | null
  // The sticker that opened the sheet.
  highlighted: string | null
  installed: boolean
  busy: boolean
  message: string
}
export const maxStickerPackItems = 120
export const maxStickerPackTitle = 64
export const stickerPackItemURL = (setId: string, itemId: string): string => `morse://app/__sticker-pack/${setId}/${itemId}`
export const validStickerId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

// #369: what a cell draws before its sticker has come, as Telegram's server attaches it to a sticker document (TA
// TL_photoPathSize, TLRPC.java:56979-56995 · TI immediateThumbnailData). The outline is the form the server writes
// (morse-sticker-thumbs.js isOutline): shapes of M x y, one or more L x y, then Z; whole numbers 0-512 without a
// leading 0, in the sticker's own frame (longer side 512); at most 2048 characters. Anything else is not drawn.
export const maxStickerOutline = 2048
const outlineNumber = '(?:0|[1-9]\\d{0,2})'
const outlineForm = new RegExp(`^(?:M${outlineNumber} ${outlineNumber}(?:L${outlineNumber} ${outlineNumber})+Z)+$`)
export function validStickerOutline(value: unknown): value is string {
  if (typeof value !== 'string' || !value.length || value.length > maxStickerOutline || !outlineForm.test(value)) return false
  for (const number of value.match(/\d+/g) ?? []) if (Number(number) > 512) return false
  return true
}
// The thumbnail: exactly sticker_thumbs/<this sticker's sha>.v<n>.webp, n from 1 — the server's only folder for them
// (storage.rules sticker_thumbs, no client write); a path anywhere else is not read.
export function validStickerThumbPath(value: unknown, id: string): value is string {
  return typeof value === 'string' && validStickerId(id) && new RegExp(`^sticker_thumbs/${id}\\.v[1-9]\\d{0,5}\\.webp$`).test(value)
}
export const maxStickerThumbBytes = 32 * 1024
// #369 §6-1: an mp4 sticker's first frame, beside it in its pack's folder — a PNG, 512 on its longer side, at most 2 MB.
export const maxStickerStillBytes = 2 * 1024 * 1024
export const stickerStillPath = (setId: string, itemId: string): string => `sticker_sets/${setId}/${itemId}.still.png`
export function validStickerStill(bytes: Uint8Array): boolean {
  if (bytes.length < 33 || bytes.length > maxStickerStillBytes) return false
  if (![137, 80, 78, 71, 13, 10, 26, 10].every((byte, at) => bytes[at] === byte) || ![73, 72, 68, 82].every((byte, at) => bytes[12 + at] === byte)) return false
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), width = view.getUint32(16), height = view.getUint32(20)
  return Math.min(width, height) >= 1 && Math.max(width, height) === 512
}
export const stickerPackThumbURL = (setId: string, itemId: string): string => `morse://app/__sticker-pack/${setId}/${itemId}/thumb`
// A cell's layers, under to over, in Telegram's order (TA StickerEmojiCell.java:241-260 · TI EmojiKeyboardItemLayer.swift:206-210):
// a sticker this window has already drawn comes at once from main's cache, alone; else the outline in the panel's
// placeholder colour — or, with none, a rounded square (TA DocumentObject.getSvgRectThumb, :110-121), never an empty
// cell — then the thumbnail, then the sticker, each lower layer going once the sticker is drawn.
export type StickerCellLayer = 'placeholder' | 'outline' | 'thumb' | 'original'
export function stickerCellLayers(item: Pick<StickerPackItem, 'outline' | 'thumb'>, shown: boolean): StickerCellLayer[] {
  if (shown) return ['original']
  return [item.outline ? 'outline' : 'placeholder', ...(item.thumb ? ['thumb' as const] : []), 'original']
}
