// P2 gaps-14 #2 (tdesktop StickersListWidget::searchForSets → Stickers::getListByEmoji, chat_helpers/stickers_list_widget.cpp:690-712):
// the sticker tab's search — the words become emoji by the emoji keywords (as the emoji tab's search), or an emoji typed is itself
// the query; the installed sets' stickers whose emoji hold one of them are listed, by the emoji's order and then the sets'. A
// favourite carries no emoji, so only set stickers are found, as tdesktop's local half finds set stickers. Finding sets not
// installed is the server's half (messages.searchStickerSets) — Morse has no such server.
const bare = (text: string): string => text.replace(/️/gu, '')
const typedEmoji = /\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic}️?)*/gu
export function stickerSearchEmoji(query: string, keywordEmoji: readonly string[] | null): string[] {
  const typed = [...query.trim().matchAll(typedEmoji)].map(match => match[0])
  return typed.length ? typed : [...(keywordEmoji ?? [])]
}
export const stickerSearchLimit = 200
// The item's type is the pack's own (a set's StickerPackItem), so a found sticker goes on as one.
type ItemOf<Pack extends { items: readonly unknown[] }> = Pack['items'][number]
export function stickersForEmoji<Pack extends { id: string; items: readonly { id: string; emoji: string }[] }>(
  packs: readonly Pack[], emoji: readonly string[], limit = stickerSearchLimit): { pack: Pack; item: ItemOf<Pack> }[] {
  const found: { pack: Pack; item: ItemOf<Pack> }[] = [], seen = new Set<string>()
  for (const one of emoji.map(bare).filter(Boolean)) {
    for (const pack of packs) for (const item of pack.items) {
      const key = `${pack.id}/${item.id}`
      if (seen.has(key) || !bare(item.emoji).includes(one)) continue
      seen.add(key); found.push({ pack, item })
      if (found.length >= limit) return found
    }
  }
  return found
}
