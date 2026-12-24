// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import type { StickerPack, StickerPackItem } from './sticker-packs'

// gaps-4 #11: tdesktop's sticker suggestions by emoji (chat_helpers/field_autocomplete.cpp updateStickersByEmoji
// :2102-2117): when the field's whole text is one emoji, the stickers listed under it (getStickerSuggestions :461-). Here
// the installed sets' stickers, as this window holds them (each under its first emoji, sticker-pack-read.ts), the sets in
// their order (newest install first) and each sticker once, up to a strip's worth.
export const maxStickerSuggestions = 50
// The emoji's variation selector (U+FE0F) is not part of what it means: «❤️» and «❤» are one emoji.
const plain = (emoji: string): string => emoji.replace(/️/gu, '')
const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
// The text, trimmed, is exactly one emoji (one grapheme with a pictograph in it): that emoji, without its variation selector.
export function singleEmoji(text: string): string | null {
  const trimmed = text.trim()
  if (!trimmed || trimmed.length > 32 || !segmenter) return null
  const parts = [...segmenter.segment(trimmed)]
  if (parts.length !== 1 || !/\p{Extended_Pictographic}/u.test(trimmed)) return null
  return plain(trimmed)
}
export function stickerSuggestions(packs: readonly StickerPack[], emoji: string): { pack: StickerPack; item: StickerPackItem }[] {
  if (!emoji) return []
  const out: { pack: StickerPack; item: StickerPackItem }[] = [], seen = new Set<string>()
  for (const pack of packs) for (const item of pack.items) {
    if (!item.emoji || plain(item.emoji) !== emoji || seen.has(`${pack.id}/${item.id}`)) continue
    seen.add(`${pack.id}/${item.id}`); out.push({ pack, item })
    if (out.length === maxStickerSuggestions) return out
  }
  return out
}
