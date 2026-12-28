import { morseFirstWebHost } from './text-links'
import { tr } from './i18n'

// Review 11-23 11:24 (contracts/sticker-pack-link.md §2 · §7-1): a sticker pack's link, Telegram's addstickers path
// (tdesktop boxes/sticker_set_box.cpp:827-830 copies t.me/addstickers/<short_name>), keyed in stage 1 by the pack's own
// id — stickerSets/{setId}, twenty letters and digits (sticker-packs.ts createPack, Firestore's auto-id).
export const validStickerSetId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9]{20}$/.test(value)
export function stickerPackLinkURL(setId: string): string {
  if (!validStickerSetId(setId)) throw new Error(tr('스티커팩을 찾을 수 없어요.'))
  return `https://${morseFirstWebHost}/addstickers/${setId}`
}
// The words «공유 문구 복사» copies, iOS's bytes (MorseStickerCopy.shareText, 1ad3faf0; review 11-23 13:4x): the link
// first, then the pack's title — a link card draws the text's first link, and a title is the maker's own words that
// could read as an address (Telegram sends the link alone).
export function stickerPackShareText(title: string, setId: string): string {
  return tr('{0}\n[{1}] 스티커팩', [stickerPackLinkURL(setId), title])
}
