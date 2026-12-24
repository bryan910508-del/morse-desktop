// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.

// backlog #70: the emoji panel's cells — an emoji and its skin tones are one cell, drawn in the tone chosen for that
// emoji, as tdesktop's sections hold base emoji looked up in the saved variant (chat_helpers/emoji_list_widget.cpp:1897-1900
// lookupEmojiVariant) and a choice is kept per emoji (colorChosen → saveEmojiVariant, :3316-3335).
const tones = /[\u{1F3FB}-\u{1F3FF}]/gu
const toneKey = (emoji: string): string => emoji.replace(tones, '').replace(/️/g, '')

export interface GroupedEmoji { cells: string[]; variants: Map<string, string[]> }
// Each tone joins the emoji without tones it is made from; tones with no such emoji (a handshake of two tones) stand
// together under their first. A cell with tones keeps itself first in its picker.
export function groupEmoji(list: readonly string[]): GroupedEmoji {
  const baseOf = new Map<string, string>(), cells: string[] = [], variants = new Map<string, string[]>()
  for (const emoji of list) if (!emoji.match(tones)) { const key = toneKey(emoji); if (!baseOf.has(key)) baseOf.set(key, emoji) }
  for (const emoji of list) {
    const toned = Boolean(emoji.match(tones)), key = toneKey(emoji)
    if (!toned) { cells.push(emoji); continue }
    let base = baseOf.get(key)
    if (!base) { base = emoji; baseOf.set(key, emoji); cells.push(emoji) }
    const group = variants.get(base) ?? (base === emoji ? [] : [base])
    if (!group.includes(emoji)) group.push(emoji)
    variants.set(base, group)
  }
  return { cells, variants }
}
// #70 P3 (review 12-02 15:0x ③): one tone for every emoji — tdesktop's button on the people section opens the picker for 👋
// (EmojiListWidget::showPicker, chat_helpers/emoji_list_widget.cpp:3097-3103; hasColorButton :3129-3133) and the tone chosen
// there is kept under the empty key with every emoji's own choice forgotten (colorChosen :3317-3330 → Settings::
// saveAllEmojiVariants, core/core_settings.cpp:1670-1676).
export const allTonesKey = ''
export const allTonesHand = '👋'
const own = (kept: Readonly<Record<string, string>>, key: string): string | undefined => Object.prototype.hasOwnProperty.call(kept, key) ? kept[key] : undefined

// The cell's emoji (Settings::lookupEmojiVariant, core_settings.cpp:1644-1656): the tone kept for it, when that is one of its
// own; else the tone kept for all, in its form of this emoji (the form whose every tone is that one).
export function shownEmoji(base: string, kept: Readonly<Record<string, string>>, grouped: GroupedEmoji): string {
  const group = grouped.variants.get(base), variant = own(kept, base)
  if (variant && group?.includes(variant)) return variant
  const all = own(kept, allTonesKey)
  const tone = all?.match(tones)?.[0]
  if (!group || !tone) return base
  return group.find(item => { const found = item.match(tones); return Boolean(found?.length) && found!.every(each => each === tone) }) ?? base
}
// Settings::hasChosenEmojiVariant (core_settings.cpp:1658-1661): a choice of its own, or a tone for all.
export function hasChosenVariant(kept: Readonly<Record<string, string>>, base: string, grouped: GroupedEmoji): boolean {
  const variant = own(kept, base)
  return Boolean(variant && grouped.variants.get(base)?.includes(variant)) || own(kept, allTonesKey) !== undefined
}
// A press on a cell (EmojiListWidget::mousePressEvent, emoji_list_widget.cpp:2867-2877): with tones and none chosen the
// picker opens at once; with one chosen, after a press held kColorPickerDelay (:73); without tones, a plain click.
export const emojiHoldMs = 500
export function emojiPress(kept: Readonly<Record<string, string>>, base: string, grouped: GroupedEmoji): 'picker' | 'hold' | 'none' {
  if (!grouped.variants.has(base)) return 'none'
  return hasChosenVariant(kept, base, grouped) ? 'hold' : 'picker'
}
// The kept tones with this emoji's choice — its own tone, or none for the emoji as it is (kept as a choice while a tone for
// all is kept, as tdesktop's saveEmojiVariant keeps variant 0, core_settings.cpp:1663-1668).
export function keepVariant(kept: Readonly<Record<string, string>>, base: string, variant: string, grouped: GroupedEmoji): Record<string, string> {
  const next = { ...kept }
  if (!grouped.variants.get(base)?.includes(variant)) return next
  if (variant === base && own(kept, allTonesKey) === undefined) delete next[base]; else next[base] = variant
  return next
}
// The tone for all: one of 👋's forms, every emoji's own choice forgotten.
export function keepAllVariants(kept: Readonly<Record<string, string>>, variant: string, grouped: GroupedEmoji): Record<string, string> {
  if (!grouped.variants.get(allTonesHand)?.includes(variant)) return { ...kept }
  return { [allTonesKey]: variant }
}

// tdesktop keeps them in its settings; here on this device (one value for the app), a window with no storage keeps them
// while it lives.
const storageKey = 'morse.emojiVariants'
export function readEmojiVariants(): Record<string, string> {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? '{}') as unknown
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[0].length <= 32 && entry[1].length <= 64).slice(0, 1000))
  } catch { return {} }
}
function store(next: Record<string, string>): Record<string, string> {
  try { localStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* kept while this window lives */ }
  return next
}
export function saveEmojiVariant(kept: Readonly<Record<string, string>>, base: string, variant: string, grouped: GroupedEmoji): Record<string, string> {
  return store(keepVariant(kept, base, variant, grouped))
}
export function saveAllEmojiVariants(kept: Readonly<Record<string, string>>, variant: string, grouped: GroupedEmoji): Record<string, string> {
  return store(keepAllVariants(kept, variant, grouped))
}
