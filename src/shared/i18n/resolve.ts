// Kept apart from the dictionaries so main's start-up entry can read it without loading them.
export type Language = 'ko' | 'en' | 'ru'
export function isLanguage(value: unknown): value is Language { return value === 'ko' || value === 'en' || value === 'ru' }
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
