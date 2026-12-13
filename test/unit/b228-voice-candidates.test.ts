import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { transcribeWithCandidates, transcriptCandidates, transcriptConfidenceFloor, transcriptLanguageNames } from '../../src/shared/voice-transcript-locale'

// backlog #228 v3 (review 12-07 09:48 ②, the three apps' rule — iOS reports/ios/2026-12-07-plan-voice-transcript-candidates.md):
// the user's phone wrote a Russian voice message out as Korean words — the sender wrote Korean in that chat, so the rule
// chose Korean, and the recognizer's own doubt was thrown away. Now: the rule's language first; under a confidence of 0.5
// the other languages this Mac takes in turn (the app's, then ko · ru · en · ja), stopping at the first that clears it, else
// the most confident. And a transcript's menu «다른 언어로 텍스트 변환» writes it out again in the language chosen.
// Telegram transcribes on its server, which finds the language itself (TelegramCore Transcription.swift:18-26).

test('VC-1 the candidates: the rule\'s language, the app\'s, then ko · ru · en · ja — each once, only what this Mac takes', () => {
  const supported = ['ko-KR', 'ru-RU', 'en-US', 'en-GB', 'ja-JP']
  // 09:5x (b228-voice-menu VC-6): the sender's and the other side's languages come between the rule's and the app's.
  assert.deepEqual(transcriptCandidates('ko', 'ko', null, 'ko', supported, 'KR'), ['ko-KR', 'ru-RU', 'en-US', 'ja-JP'])
  assert.deepEqual(transcriptCandidates('ru', 'ru', null, 'en', supported, 'GB'), ['ru-RU', 'en-GB', 'ko-KR', 'ja-JP'])
  assert.deepEqual(transcriptCandidates(null, null, null, 'ko', ['ko-KR', 'en-US'], null), ['ko-KR', 'en-US'])
})

test('VC-2 stop at the first that clears 0.5, else the most confident', async () => {
  assert.equal(transcriptConfidenceFloor, 0.5)
  const asked: string[] = []
  const run = (answers: Record<string, number>) => async (locale: string) => { asked.push(locale); return { status: 'ok' as const, text: locale, confidence: answers[locale] ?? 0 } }
  const sure = await transcribeWithCandidates(['ko-KR', 'ru-RU', 'en-US'], run({ 'ko-KR': 0.82 }))
  assert.deepEqual([sure.status === 'ok' && sure.text, asked], ['ko-KR', ['ko-KR']])
  asked.length = 0
  const doubt = await transcribeWithCandidates(['ko-KR', 'ru-RU', 'en-US'], run({ 'ko-KR': 0.2, 'ru-RU': 0.71 }))
  assert.deepEqual([doubt.status === 'ok' && doubt.text, asked], ['ru-RU', ['ko-KR', 'ru-RU']])
  asked.length = 0
  const none = await transcribeWithCandidates(['ko-KR', 'ru-RU', 'en-US'], run({ 'ko-KR': 0.2, 'ru-RU': 0.31, 'en-US': 0.1 }))
  assert.deepEqual([none.status === 'ok' && none.text, asked.length], ['ru-RU', 3])
  const denied = await transcribeWithCandidates(['ko-KR', 'ru-RU'], async () => ({ status: 'denied' as const }))
  assert.equal(denied.status, 'denied', 'no permission: said at once, not asked again per language')
})

test('VC-3 the Mac\'s recognizer says how sure it is: the segments\' confidence weighed by their length', () => {
  const swift = readFileSync('native/morse-media/main.swift', 'utf8')
  assert.match(swift, /let segments = result\.bestTranscription\.segments/)
  assert.match(swift, /confidence = total > 0 \? weighted \/ total : 0/)
  assert.match(swift, /return \["status": "ok", "text": text, "confidence": confidence\]/)
  assert.match(readFileSync('src/main/platform/media-helper.ts', 'utf8'), /confidence: typeof reply\.confidence === 'number' && Number\.isFinite\(reply\.confidence\) \? Math\.max\(0, Math\.min\(1, reply\.confidence\)\) : 0/)
})

test('VC-4 main goes through the candidates, or the one language the person chose', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /handle\('transcribe-voice', async \(uid, bytes, chatId, messageId, chosen\) => \{/)
  assert.match(main, /const candidates = typeof chosen === 'string' && chosen in transcriptLanguageNames \? \[transcriptLocale\(chosen, speech\.locales, speech\.region, locale\(\)\)\]\n\s+: transcriptCandidates\(spoken, sender, others, appLanguage\(\), speech\.locales, speech\.region\)/)
  assert.match(main, /return transcribeWithCandidates\(candidates, candidate => mediaHelper\.transcribe\(bytes, candidate\)\)/)
  assert.deepEqual(Object.keys(transcriptLanguageNames), ['ko', 'en', 'ru', 'ja'])
})

test('VC-5 a transcript\'s menu writes it out again in another language', () => {
  // 09:5x (b228-voice-menu VC-8): the entry is the message menu's, from the shared transcript store.
  const message = readFileSync('src/renderer/src/history/voice-transcripts.tsx', 'utf8')
  assert.match(message, /label: tr\('다른 언어로 텍스트 변환'\)/)
  assert.match(message, /title=\{tr\('변환할 언어'\)\}/)
  assert.match(message, /window\.morse\.transcribeVoice\(accountUid, bytes, chatId, message\.id, language\)/)
  // 09:5x: ru says it short (marketing's short line).
  for (const [ko, en, ru] of [['다른 언어로 텍스트 변환', 'Transcribe in another language', 'На другом языке'], ['변환할 언어', 'Transcribe in', 'Язык текста']]) {
    assert.equal(JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8'))[ko!], en); assert.equal(JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8'))[ko!], ru)
  }
})
