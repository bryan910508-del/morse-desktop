import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { keepAvailableRooms, normalizeTranslateTarget, rememberRoomTarget, translateLanguages, translateTarget, translateTargetMax, translateTargetName, translateTargets } from '../../src/shared/translate-target'

// Backlog #119 Desktop (review 11-29 17:2x — 3 월; contracts/translate-target.md): a room's messages are translated into the
// language chosen for that room, kept on this device per account and room, the app's language by default — as Telegram's
// three apps keep a chat's language on the device (TA TranslateController.java:265-300 · :1874-1876, TI ChatTranslation.swift
// :8-60, tdesktop history_view_translate_bar.cpp:441-456 · translate_box.cpp:599-604). The 30 languages are those Apple's and
// ML Kit's on-device translation share (contract §2-3), the server's table the same (claude/server-translate-30 6e7a4c86).
const thirty = ['ar', 'zh', 'nl', 'en', 'fr', 'de', 'hi', 'id', 'it', 'ja', 'ko', 'pl', 'pt', 'ru', 'es', 'th', 'tr', 'uk', 'vi', 'da', 'no', 'sv', 'fi', 'cs', 'el', 'he', 'hu', 'ro', 'sk', 'ms']

test('the 30 languages, one Chinese', () => {
  assert.deepEqual([...translateTargets], thirty)
  assert.equal(translateTargetMax, 1000)
})

test('contract vectors 1–6: the room\'s language when it is available, else the app\'s', () => {
  assert.equal(translateTarget(null, 'ko', thirty), 'ko')
  assert.equal(translateTarget('ja', 'ko', thirty), 'ja')
  assert.equal(translateTarget('ja', 'ko', ['ko', 'en', 'ru']), 'ko')
  assert.equal(translateTarget('ko', 'ko', thirty), 'ko')
  assert.equal(translateTarget(normalizeTranslateTarget('nb'), 'en', thirty), 'no')
  assert.equal(translateTarget(normalizeTranslateTarget('yue'), 'ko', thirty), 'ko')
})

test('a language code is taken as the table writes it; Norwegian Bokmål is «no» (TA :273-275)', () => {
  assert.equal(normalizeTranslateTarget('nb'), 'no')
  assert.equal(normalizeTranslateTarget('NB'), 'no')
  assert.equal(normalizeTranslateTarget('JA'), 'ja')
  for (const bad of ['yue', 'ja-JP', 'zh-Hant', '', 'x'.repeat(40), 3, null]) assert.equal(normalizeTranslateTarget(bad as unknown as string), null, String(bad))
})

test('a language\'s name: the app\'s word for it, and its own in brackets (tdesktop Ui::LanguageName)', () => {
  assert.equal(translateTargetName('ja', 'ko'), '일본어 (日本語)')
  assert.equal(translateTargetName('ko', 'ko'), '한국어')
  assert.equal(translateTargetName('en', 'en'), 'English')
})

// Review 11-29 23:4x: a name starts with a capital letter where the language writes one — Intl gives Russian names in
// lower case («английский»); iOS and Android show «Английский». The first letter alone, by that language's own rule.
test('a language\'s name begins with a capital letter where its language has them', () => {
  assert.equal(translateTargetName('en', 'ru'), 'Английский (English)')
  assert.equal(translateTargetName('ru', 'en'), 'Russian (Русский)')
  assert.equal(translateTargetName('fr', 'ru'), 'Французский (Français)')
  assert.equal(translateTargetName('ja', 'ko'), '일본어 (日本語)', 'no capitals: as it was')
})

test('contract vectors 4, 7, 8: kept per room, the app\'s language not kept, the oldest of 1,001 let go', () => {
  let map: Record<string, [string, number]> = {}
  map = rememberRoomTarget(map, 'r1', 'ja', 'ko', 1)
  assert.deepEqual(map, { r1: ['ja', 1] })
  map = rememberRoomTarget(map, 'r1', 'ko', 'ko', 2)
  assert.deepEqual(map, {}, 'the app\'s own language is the default, not kept')
  for (let i = 0; i < 1001; i++) map = rememberRoomTarget(map, `r${i}`, 'ja', 'ko', 10 + i)
  assert.equal(Object.keys(map).length, 1000)
  assert.equal(map.r0, undefined, 'the one used longest ago goes')
  assert.deepEqual(map.r1000, ['ja', 1010])
})

test('wired: the language goes with each request and into each kept answer; the room menu chooses it; notes have none', () => {
  assert.match(readFileSync('src/shared/translation.ts', 'utf8'), /export function translationTarget\(target\?: string \| null\): string \{/)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /handle\('translation-gate', async \(uid, chatId, messageId, target\) => \{/)
  assert.match(main, /translator\.differs\(text, translationTarget\(normalizeTranslateTarget\(target\)\)\)/)
  assert.match(main, /translator\.translate\(session\.translationSource\(identifier\(chatId\), id\), translationTarget\(normalizeTranslateTarget\(target\)\)\)/)
  assert.match(readFileSync('src/main/platform/translation.ts', 'utf8'), /private key\(text: string, target: string\): string \{ return createHash\('sha256'\)\.update\(target\)/)
  assert.match(readFileSync('src/main/messaging/server-translation.ts', 'utf8'), /return hash\.update\(target\)\.update\('\\0'\)\.update\(roomId\)/)
  const renderer = readFileSync('src/renderer/src/app/translations.ts', 'utf8')
  assert.match(renderer, /const keyOf = \(accountUid: string, chatId: string, messageId: string\): string => `\$\{accountUid\}\\n\$\{chatId\}\\n\$\{messageId\}\\n\$\{roomTarget\(accountUid, chatId\)\}`/)
  assert.match(renderer, /window\.morse\.translateMessage\(accountUid, chatId, message\.id, roomTarget\(accountUid, chatId\)\)/)
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /!pending && !chatId\.startsWith\('memo_'\) && canTranslate && \{ label: tr\('번역할 말: \{0\}', \[translateTargetName\(translateTo, language\(\)\)\]\)/)
  assert.match(readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8'), /open\(translationMenuEntry\([^\n]*\), translateOtherEntry\(accountUid, chatId, message, autoTranslateRef\.current\)\)/)
  assert.match(readFileSync('src/renderer/src/app/translate-target.ts', 'utf8'), /const storagePrefix = 'morse\.translateTo\.'/)
})

// Review 11-29 23:4x (contract §2-3 «the table ∩ LanguageAvailability»): on the Mac's own route the choice offers what Apple
// translates here — installed, or to be downloaded (asked when chosen, as iOS B259) — and hides what it cannot (macOS
// 26.7.3 has 22 of the 30: fi cs el he hu ro sk ms unsupported). The server's route offers its table; none, nothing.
test('the languages offered follow the route; on the Mac, Apple\'s own answer', () => {
  const answer: Record<string, string> = Object.fromEntries(translateTargets.map(code => [code, ['fi', 'cs', 'el', 'he', 'hu', 'ro', 'sk', 'ms'].includes(code) ? 'unsupported' : code === 'ja' ? 'download' : 'ready']))
  const device = translateLanguages('device', answer)
  assert.equal(device.length, 22)
  assert.deepEqual(device.find(item => item.code === 'ja'), { code: 'ja', state: 'download' })
  assert.equal(device.find(item => item.code === 'fi'), undefined)
  assert.deepEqual(device.map(item => item.code), translateTargets.filter(code => answer[code] !== 'unsupported'), 'the table\'s order')
  assert.equal(translateLanguages('device', {}).length, 0, 'no answer: nothing offered')
  assert.equal(translateLanguages('server', null).length, 30)
  assert.ok(translateLanguages('server', null).every(item => item.state === 'ready'))
  assert.deepEqual(translateLanguages('none', answer), [])
})

test('a room kept in a language this route cannot translate goes back to the app\'s, and the kept value goes', () => {
  const kept: Record<string, [string, number]> = { r1: ['fi', 1], r2: ['ja', 2], r3: ['es', 3] }
  const next = keepAvailableRooms(kept, ['ja', 'es', 'ko'])
  assert.deepEqual(next, { r2: ['ja', 2], r3: ['es', 3] })
  assert.equal(translateTarget('fi', 'ko', ['ja', 'es', 'ko']), 'ko')
  assert.equal(keepAvailableRooms(kept, ['fi', 'ja', 'es']), kept, 'nothing to drop: the same map')
})

test('wired: the Mac\'s helper takes any table language and answers what it can; main and the room store use it', () => {
  const helper = readFileSync('native/morse-translate/main.swift', 'utf8')
  assert.doesNotMatch(helper, /\["ko", "en", "ru"\]\.contains\(target\)/, 'a room\'s language other than the three is not dropped')
  assert.match(helper, /op == "availability"/)
  assert.match(helper, /let checker = LanguageAvailability\(\)\n\s*let supported = Set\(await checker\.supportedLanguages/)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /handle\('translation-languages', async uid => \{/)
  assert.match(main, /translateLanguages\(route, route === 'device' \? await translator\.availability\(translateTargets\) : null\)/)
  const store = readFileSync('src/renderer/src/app/translate-target.ts', 'utf8')
  assert.match(store, /keepAvailableRooms\(/)
  const box = readFileSync('src/renderer/src/history/translate-target-box.tsx', 'utf8')
  assert.match(box, /item\?\.state === 'download'/)
  assert.match(box, /window\.morse\.openTranslationSettings\(\)/)
})
