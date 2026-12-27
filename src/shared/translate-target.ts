// Backlog #119 (contracts/translate-target.md): the language a room's messages are translated into. Telegram's three apps
// keep it per chat on the device (TA TranslateController.java:265-300 getDialogTranslateTo · :1874-1876, TI
// TranslateUI ChatTranslation.swift:8-60 · :89 · :107, tdesktop history_view_translate_bar.cpp:441-456 ·
// translate_box.cpp:599-604). Morse keeps it per account and room on this device; the app's language is the default.

// The 30 languages both Apple's on-device translation (native/morse-translate onDeviceRoots) and ML Kit translate — `nb`
// written `no`, Cantonese (`yue`, Apple only) left out (contract §2-3); the server takes the same table
// (morse-translation.js LANGUAGES, claude/server-translate-30). One Chinese, as tdesktop's list has one
// (ui/boxes/choose_language_box.cpp:48) and ML Kit one model.
export const translateTargets: readonly string[] = ['ar', 'zh', 'nl', 'en', 'fr', 'de', 'hi', 'id', 'it', 'ja', 'ko', 'pl', 'pt', 'ru', 'es', 'th', 'tr',
  'uk', 'vi', 'da', 'no', 'sv', 'fi', 'cs', 'el', 'he', 'hu', 'ro', 'sk', 'ms']
// Rooms kept per account; past it, the one chosen longest ago goes.
export const translateTargetMax = 1000

// A code as the table writes it, or none: lower case, Norwegian Bokmål as «no» (TA :273-275, TI Translate.swift:169-171).
// Apple's on-device translation takes «no» as it is (checked on macOS 26.7.3: LanguageAvailability says en→no and
// en→nb both supported; its supportedLanguages names «nb»), so the Mac's helper is sent «no» too.
export function normalizeTranslateTarget(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 8) return null
  const code = raw.toLowerCase() === 'nb' ? 'no' : raw.toLowerCase()
  return translateTargets.includes(code) ? code : null
}

// #105 (review 12-04 23:28): the app's language as a room's default — Japanese only when this device's translation offers it
// (or before that is known); else English, as the policy pages and the emoji words fall back for ja.
export function appTranslateTarget(app: string, offered: readonly string[] | null): string {
  return app === 'ja' && offered !== null && !offered.includes('ja') ? 'en' : app
}

// The one rule (contract §2-4): the room's language when this device's route has it, else the app's.
export function translateTarget(saved: string | null, app: string, available: readonly string[]): string {
  return saved && available.includes(saved) ? saved : app
}

// A language's name as tdesktop writes it (Ui::LanguageName): the interface's word for it, then its own in brackets when
// they differ — each beginning with a capital letter where its language has them, by that language's own rule (Intl gives
// «английский», «français»; iOS and Android show «Английский», review 11-29 23:4x).
export function translateTargetName(code: string, ui: string): string {
  const name = (locale: string): string => {
    let text = code
    try { text = new Intl.DisplayNames([locale], { type: 'language' }).of(code) ?? code } catch { /* the code itself */ }
    const [first = '', ...rest] = [...text]
    try { return first.toLocaleUpperCase(locale) + rest.join('') } catch { return first.toUpperCase() + rest.join('') }
  }
  const here = name(ui), own = name(code)
  return here === own ? here : `${here} (${own})`
}

// The kept choices after one more: the app's own language is the default and is not kept; past the bound, the oldest goes.
export function rememberRoomTarget(map: Readonly<Record<string, [string, number]>>, room: string, lang: string, app: string, now: number): Record<string, [string, number]> {
  const next: Record<string, [string, number]> = { ...map }
  delete next[room]
  if (lang !== app) next[room] = [lang, now]
  const rooms = Object.keys(next)
  if (rooms.length > translateTargetMax) {
    rooms.sort((a, b) => next[a]![1] - next[b]![1])
    for (const old of rooms.slice(0, rooms.length - translateTargetMax)) delete next[old]
  }
  return next
}

// Review 11-29 23:4x (contract §2-3 «the table ∩ LanguageAvailability»): what the choice offers on a route. On the Mac's
// own ('device') the table's languages Apple translates here — 'ready' (installed) or 'download' (to be downloaded, asked
// when chosen, as iOS B259) — in the table's order, the unsupported hidden (macOS 26.7.3 has 22 of the 30). The server's
// route offers its table (LANGUAGES, the same 30); no route, nothing.
export type TranslateLanguageState = 'ready' | 'download'
export interface TranslateLanguage { code: string; state: TranslateLanguageState }
export function translateLanguages(route: string, availability: Readonly<Record<string, string>> | null): TranslateLanguage[] {
  if (route === 'server') return translateTargets.map(code => ({ code, state: 'ready' }))
  if (route !== 'device' || !availability) return []
  return translateTargets.flatMap(code => availability[code] === 'ready' || availability[code] === 'download' ? [{ code, state: availability[code] as TranslateLanguageState }] : [])
}
// The kept rooms whose language the route translates; a room in another goes back to the app's language. Nothing to drop,
// the same map.
export function keepAvailableRooms(map: Readonly<Record<string, [string, number]>>, available: readonly string[]): Record<string, [string, number]> {
  const rooms = Object.keys(map).filter(room => !available.includes(map[room]![0]))
  if (!rooms.length) return map as Record<string, [string, number]>
  const next: Record<string, [string, number]> = { ...map }
  for (const room of rooms) delete next[room]
  return next
}
