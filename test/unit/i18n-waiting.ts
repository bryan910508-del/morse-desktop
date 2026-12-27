// Words that are in en.json and not yet in the other tables: marketing writes their Russian and Japanese and reads them back first. Until then such a word
// is shown in Korean there, so each stands here by name, and i18n-coverage.test.ts and b0315-ja.test.ts fail once the table has it and it is still listed.
// Empty before a release.
export const waitingWords: Readonly<Record<'ru' | 'ja', readonly string[]>> = { ru: [], ja: [] }
