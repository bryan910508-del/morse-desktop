// Kept apart from the dictionaries so main's start-up entry can read it without loading them.
export type Language = 'ko' | 'en' | 'ru' | 'ja'
export function isLanguage(value: unknown): value is Language { return value === 'ko' || value === 'en' || value === 'ru' || value === 'ja' }
// The saved choice, otherwise the first of the system's languages Morse has, otherwise English — as the iOS app, whose
// bundle takes the first preferred language it has and else its development region, and as Telegram's own words.
export function resolveLanguage(saved: unknown, system: readonly string[]): Language {
  if (isLanguage(saved)) return saved
  for (const name of system) {
    const code = name.split(/[-_]/)[0]?.toLowerCase()
    if (isLanguage(code)) return code
  }
  return 'en'
}
// #656: a version up to 0.241.61 refuses its whole settings file, and so does not open, over a language it does not have. One added since is
// kept beside it, under a key those versions leave out; they then follow the system's language.
export function languageToStore(chosen: Language | null): { language: Language | null; languageChoice?: Language } {
  return chosen === null || chosen === 'ko' || chosen === 'en' || chosen === 'ru' ? { language: chosen } : { language: null, languageChoice: chosen }
}
export function storedLanguage(preferences: { language?: unknown; languageChoice?: unknown } | null | undefined): Language | null {
  return [preferences?.languageChoice, preferences?.language].find(isLanguage) ?? null
}
