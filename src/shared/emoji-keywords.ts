// Backlog #90 (c) (plan reports/desktop/2026-11-29-emoji-keywords-plan.md §5): emoji by a word typed in the field, from the
// Unicode CLDR annotations carried in the app. One file per language, the same bytes in the three apps
// (resources/emoji-keywords/emoji-keywords-{ko,en,ru}.json, made by scripts/build-emoji-keywords.cjs), and one set of test
// vectors they all run (resources/emoji-keywords/emoji-keywords-vectors.json). Telegram's words come from its server
// (tdesktop chat_helpers/emoji_keywords.cpp:386-418 messages.getEmojiKeywords); Morse's server has no such table.
export type EmojiKeywordTable = readonly (readonly [string, readonly string[]])[]
export interface EmojiQuery { text: string; exact: boolean; from: number; to: number }

export const emojiKeywordsFormat = 1
// The longest query looked for, in UTF-16 units (tdesktop takes its tables' longest word, emoji_keywords.cpp maxKeyLength;
// one fixed bound keeps the three apps alike).
export const emojiQueryMaxLength = 30
// How many emoji the strip offers at most.
export const emojiSuggestLimit = 30

// The one fold every app applies to a word, in the file and in the query: NFC, lower case without a locale (no Turkish
// rule), spaces trimmed and joined (tdesktop NormalizeQuery lower-cases, emoji_keywords.cpp:168-170).
export function normalizeKeyword(text: string): string {
  return text.normalize('NFC').toLowerCase().normalize('NFC').trim().replace(/\s+/g, ' ')
}

// Words sort by UTF-16 code units — what JavaScript's and Kotlin's string comparison do; Swift compares `.utf16`.
const before = (a: string, b: string): boolean => a < b

// A file's words, when the file is whole: format 1, the language asked for, built from a CLDR release, every word folded,
// in order and once, each with a list of emoji. Anything else is not used — the strip stays empty, nothing stops.
export function readEmojiKeywords(raw: unknown, lang: string): EmojiKeywordTable | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const file = raw as Record<string, unknown>
  if (file.format !== emojiKeywordsFormat || file.lang !== lang || typeof file.cldr !== 'string' || !file.cldr || !Array.isArray(file.keywords)) return null
  let previous: string | null = null
  for (const entry of file.keywords as unknown[]) {
    if (!Array.isArray(entry) || entry.length !== 2) return null
    const [word, emoji] = entry as [unknown, unknown]
    if (typeof word !== 'string' || !word || word.length > 200 || normalizeKeyword(word) !== word) return null
    if (previous !== null && !before(previous, word)) return null
    // A bound against a broken file, not a cut: CLDR 49's en «face» names 162 emoji.
    if (!Array.isArray(emoji) || !emoji.length || emoji.length > 1000 || emoji.some(item => typeof item !== 'string' || !item || item.length > 64)) return null
    previous = word
  }
  return file.keywords as EmojiKeywordTable
}

// The languages looked in: the app's, then English (tdesktop also asks the input method's, emoji_keywords.cpp languages()).
export function emojiKeywordLanguages(app: string): string[] {
  return app === 'en' ? ['en'] : [app, 'en']
}

// What the field asks (tdesktop SuggestionsController::getEmojiQuery, emoji_suggestions_widget.cpp:956-990): back from the
// caret, a «:» with no letter or digit before it and no space after it starts a query the caret ends; a «:» that breaks
// those rules, or one further back than the longest query, asks nothing. With no «:», the whole field is the query and
// matches a word exactly. After a «:», one character with no lower case matches that word only — «:D» (:326-335) — unless
// it is a letter with no case at all (Hangul, kana, CJK): the rule keeps «:D» from asking for every word in d, which a
// caseless letter never meant, so «:웃» finds 웃음 as «:w» finds wave (review 11-29 15:4x).
export function emojiQuery(value: string, caret: number): EmojiQuery | null {
  const end = Math.max(0, Math.min(caret, value.length))
  for (let index = end; index > 0;) {
    index--
    if (value[index] === ':') {
      const previous = index > 0 ? value[index - 1]! : ''
      if (previous && /[\p{L}\p{N}]/u.test(previous)) return null
      if (index + 1 === end || /\s/u.test(value[index + 1]!)) return null
      const text = value.slice(index + 1, end)
      const caseless = /\p{L}/u.test(text) && text.toLowerCase() === text.toUpperCase()
      const exact = [...text].length === 1 && !/\p{Ll}/u.test(text) && !caseless
      return { text, exact, from: index, to: end }
    }
    if (end - index > emojiQueryMaxLength) return null
  }
  const from = value.length - value.trimStart().length, to = value.trimEnd().length
  if (to <= from || to - from > emojiQueryMaxLength) return null
  return { text: value.slice(from, to), exact: true, from, to }
}

// The emoji for a query: each table in the order given (tdesktop EmojiKeywords::query, emoji_keywords.cpp:608-640, drops an
// emoji an earlier language gave); within one, the words that match — the same word, or for a «:» query every word that
// starts with it, found from its first place by halving (LangPack::query :473-497) — shorter words first, then the file's
// order, each word's emoji in their order (TI EmojiKeywords.swift sorts by length). At most `limit`.
export function searchEmojiKeywords(tables: readonly EmojiKeywordTable[], query: string, exact: boolean, limit = emojiSuggestLimit): string[] {
  const word = normalizeKeyword(query)
  if (!word) return []
  const found: string[] = []
  for (const table of tables) {
    let low = 0, high = table.length
    while (low < high) { const middle = (low + high) >> 1; if (before(table[middle]![0], word)) low = middle + 1; else high = middle }
    const matches: (readonly [string, readonly string[]])[] = []
    for (let index = low; index < table.length; index++) {
      const entry = table[index]!
      if (exact ? entry[0] !== word : !entry[0].startsWith(word)) break
      matches.push(entry)
    }
    matches.sort((a, b) => a[0].length - b[0].length)
    for (const [, emoji] of matches) for (const item of emoji) {
      if (found.includes(item)) continue
      found.push(item)
      if (found.length >= limit) return found
    }
  }
  return found
}
