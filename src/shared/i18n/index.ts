import english from './en.json'
import russian from './ru.json'
// #105: Japanese by contracts/i18n-ja-glossary.md (§1 words, §2 tone); the list keeps its order with ja last (review 22:13).
import japanese from './ja.json'
// #1093 (the user 12-27 14:22): Korean said more softly than the code's words. The words in the code are the names the other languages go by, so they
// stay as they are and only what Korean shows is here; a text that is not here is shown as the code says it.
import korean from './ko.json'
import { isLanguage, type Language } from './resolve'

// The app's words are written in Korean and looked up here, as iOS LocalizationService keeps one dictionary per
// language: the Korean text is the key, a missing translation falls back to Korean, and `{0}` marks a value.
export { isLanguage, resolveLanguage, type Language } from './resolve'
export const languages: readonly Language[] = ['ko', 'ru', 'en', 'ja']
export const languageNames: Readonly<Record<Language, string>> = { ko: '한국어', ru: 'Русский', en: 'English', ja: '日本語' }
// P2 gaps-27 ★ (tdesktop language_box.cpp:332-339): each language's English name, under its own in Settings › Language.
export const languageEnglishNames: Readonly<Record<Language, string>> = { ko: 'Korean', ru: 'Russian', en: 'English', ja: 'Japanese' }
const locales: Readonly<Record<Language, string>> = { ko: 'ko-KR', en: 'en-US', ru: 'ru-RU', ja: 'ja-JP' }

// A translation that depends on a count names its plural forms (Intl.PluralRules categories).
type Plural = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string }
type Entry = string | Plural
const tables: Readonly<Record<Language, Readonly<Record<string, Entry>>>> = {
  ko: korean as unknown as Record<string, Entry>,
  en: english as unknown as Record<string, Entry>,
  ru: russian as unknown as Record<string, Entry>,
  ja: japanese as unknown as Record<string, Entry>
}

let current: Language | null = null
export function setLanguage(next: Language): void { current = next }
// The window learns the language from its preload bridge; main's start-up entry (src/main/boot.ts) puts it in the
// environment, which main's worker threads share. A page worker or a test without either stays in Korean.
export function language(): Language {
  if (current) return current
  const scope = globalThis as { morse?: { language?: unknown }; process?: { env?: Record<string, string | undefined> } }
  const given = scope.morse?.language ?? scope.process?.env?.MORSE_LANGUAGE
  // Korean is not remembered as the answer, so a bridge that arrives later is still read.
  if (!isLanguage(given)) return 'ko'
  current = given
  return current
}
export function locale(): string { return locales[language()] }

const pluralRules = new Map<Language, Intl.PluralRules>()
function pluralForm(entry: Plural, args: readonly unknown[]): string {
  const count = args.map(arg => typeof arg === 'number' ? arg : typeof arg === 'string' ? Number(arg.replace(/[^\d.-]/g, '')) : NaN).find(Number.isFinite)
  if (count === undefined) return entry.other
  const lang = language()
  let rules = pluralRules.get(lang)
  if (!rules) { rules = new Intl.PluralRules(locales[lang]); pluralRules.set(lang, rules) }
  return entry[rules.select(count)] ?? entry.other
}

// `context` tells apart one Korean word used in two senses (Telegram's lang keys do the same with separate names):
// the dictionary keeps it as «word\u0004context», and the word alone is the fallback.
export function tr(key: string, args: readonly unknown[] = [], context?: string): string {
  const lang = language()
  const entry = (context === undefined ? undefined : tables[lang][`${key}\u0004${context}`]) ?? tables[lang][key]
  const text = entry === undefined ? key : typeof entry === 'string' ? entry : pluralForm(entry, args)
  return args.length ? given(text.replace(/\{(\d+)\}/g, (whole, index: string) => { const value = args[Number(index)]; return value === undefined ? whole : String(value) })) : text
}

// #476: whether a text is this app's own words, told by where it came from and not by how it looks: an entry of the
// language's table as it stands, or one that tr filled with values — the last few thousand of those are remembered.
const filled = new Set<string>(), filledKept = 4096
function given(text: string): string {
  filled.delete(text); filled.add(text)
  if (filled.size > filledKept) filled.delete(filled.values().next().value!)
  return text
}
const entries = new Map<Language, Set<string>>()
export function isOwnText(text: string): boolean {
  const lang = language()
  let own = entries.get(lang)
  if (!own) {
    own = new Set([...(lang === 'ko' ? Object.keys(tables.en).map(key => key.split('\u0004')[0]!) : []),
      ...Object.values(tables[lang]).flatMap(entry => typeof entry === 'string' ? [entry] : Object.values(entry))])
    entries.set(lang, own)
  }
  return own.has(text) || filled.has(text)
}
// The app's words in Korean, as a worker or the preload words them (korean.ts).
export function isKey(text: string): boolean { return Object.hasOwn(tables.en, text) }

// P2 gaps-27 ★ (tdesktop lang_cloud_manager.cpp:502-504): a plain sentence in another language than the window's (no values,
// no plural forms), and the same sentence in the window's language and then that one — once when they are the same.
export function trIn(lang: Language, key: string): string {
  const entry = tables[lang][key]
  return typeof entry === 'string' ? entry : key
}
export function inBoth(key: string, other: Language): string {
  const here = tr(key), there = trIn(other, key)
  return here === there ? here : `${here}\n\n${there}`
}

// The Korean text a translated message came from, for the few places that classify a message by its words.
let reverse: { lang: Language; exact: Map<string, string>; patterns: [RegExp, string][] } | null = null
export function sourceText(message: string): string {
  const lang = language()
  if (reverse?.lang !== lang) {
    const exact = new Map<string, string>(), patterns: [RegExp, string][] = []
    const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    for (const [key, entry] of Object.entries(tables[lang])) {
      for (const text of typeof entry === 'string' ? [entry] : Object.values(entry)) {
        if (!/\{\d+\}/.test(text)) { if (!exact.has(text)) exact.set(text, key); continue }
        // A text made only of values («{0}») would match any message, so it is left out.
        if (text.replace(/\{\d+\}/g, '').trim().length < 3) continue
        patterns.push([new RegExp(`^${text.split(/\{\d+\}/).map(escape).join('[\\s\\S]*?')}$`), key])
      }
    }
    // The most specific wording is tried first.
    const literal = (pattern: RegExp): number => pattern.source.replace(/\[\\s\\S\]\*\?/g, '').length
    patterns.sort((a, b) => literal(b[0]) - literal(a[0]))
    reverse = { lang, exact, patterns }
  }
  return reverse.exact.get(message) ?? reverse.patterns.find(([pattern]) => pattern.test(message))?.[1] ?? message
}
