// Backlog #90 (c): one language's keyword file from a CLDR annotations file (common/annotations/{lang}.xml) — run once per
// CLDR release by scripts/build-emoji-keywords.cjs, never in the app. Plan reports/desktop/2026-11-29-emoji-keywords-plan.md
// §5: every keyword and the spoken name (type="tts") is a word; the emoji in its fully qualified form, as the app's emoji
// panel draws it; no word inherited from a parent locale («↑↑↑»), no skin tone (the panel's tone choice gives those), no
// emoji the panel does not have. Words folded (normalizeKeyword), in UTF-16 order, once; each word's emoji once, in CLDR's
// order. The sha256 is that of the keywords exactly as written (JSON.stringify), so a copy in another app can be checked.
import { createHash } from 'node:crypto'
import { emojiKeywordsFormat, normalizeKeyword } from './emoji-keywords'

export interface EmojiKeywordFile { format: 1; cldr: string; lang: string; notice: string; sha256: string; keywords: [string, string[]][] }

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = (text: string): string => text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, name: string) =>
  name[0] === '#' ? String.fromCodePoint(name[1]?.toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)) : entities[name.toLowerCase()] ?? whole)
const bare = (emoji: string): string => emoji.replace(/️/g, '')
const toned = /[\u{1F3FB}-\u{1F3FF}]/u

export function emojiKeywordNotice(cldr: string, copyright: string): string {
  return `Unicode CLDR ${cldr} annotations · ${copyright} · Unicode License v3 (https://www.unicode.org/license.txt)`
}

export function buildEmojiKeywordFile(xml: string, lang: string, cldr: string, qualified: readonly string[], copyright: string): EmojiKeywordFile {
  const full = new Map<string, string>()
  for (const emoji of qualified) if (!full.has(bare(emoji))) full.set(bare(emoji), emoji)
  const words = new Map<string, string[]>()
  for (const match of xml.matchAll(/<annotation\s+cp="([^"]+)"(\s+type="tts")?\s*>([^<]*)<\/annotation>/g)) {
    const cp = decode(match[1]!), body = decode(match[3]!)
    const emoji = full.get(bare(cp))
    if (!emoji || toned.test(cp)) continue
    const names = match[2] ? [body] : body.split('|')
    for (const name of names) {
      const word = normalizeKeyword(name)
      if (!word || word === '↑↑↑') continue
      const list = words.get(word) ?? []
      if (!list.includes(emoji)) list.push(emoji)
      words.set(word, list)
    }
  }
  const keywords = [...words].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  return { format: emojiKeywordsFormat, cldr, lang, notice: emojiKeywordNotice(cldr, copyright),
    sha256: createHash('sha256').update(JSON.stringify(keywords)).digest('hex'), keywords }
}

// The file for a language not built yet: whole in form, no words, read as none (readEmojiKeywords needs a release).
export function emptyEmojiKeywordFile(lang: string): EmojiKeywordFile {
  return { format: emojiKeywordsFormat, cldr: '', lang, notice: 'Unicode CLDR annotations, not built yet · Unicode License v3 (https://www.unicode.org/license.txt)',
    sha256: createHash('sha256').update('[]').digest('hex'), keywords: [] }
}
