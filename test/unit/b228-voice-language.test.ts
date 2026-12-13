import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { speakerSample, transcriptLocale } from '../../src/shared/voice-transcript-locale'

// backlog #228 (user's phone 12-06 11:3x, the three apps' rule set by the review 14:2x): a Russian voice message was written
// out in the receiver's language — the words were recognized in the app's language (main/index.ts 'transcribe-voice'
// → locale()). The language is now (b) the one its sender writes in this chat — their latest texts read by the same language
// recognizer translation uses (native/morse-translate, NLLanguageRecognizer, Cyrillic kk → ru) — when this Mac's speech
// recognition takes it, else (c) the app's, as before. iOS: MorseVoiceTranscriptLocale (reports/ios/2026-12-06-plan-228-…).
// This Mac (12-06 14:3x): 63 locales, ru-RU · ja-JP · ko-KR · en-US/GB/… among them. Telegram transcribes on its server
// with no language asked (TelegramCore Transcription.swift:18-26) — Morse's recognition is the device's.
const supported = ['de-DE', 'en-AU', 'en-GB', 'en-US', 'ja-JP', 'ko-KR', 'ru-RU', 'zh-CN']

test('V228-1 the sample: the sender\'s latest 20 texts, newest first, only once they hold 12 letters', () => {
  assert.equal(speakerSample(['ок', 'да']), '', 'too few letters to tell')
  assert.equal(speakerSample(['Привет, как дела?']), 'Привет, как дела?')
  const many = Array.from({ length: 25 }, (_, index) => `сообщение номер ${index}`)
  assert.equal(speakerSample(many).split('\n').length, 20)
  assert.ok(speakerSample(many).startsWith('сообщение номер 0'), 'the newest (first given) lead')
})

test('V228-2 the locale: the language this Mac recognizes, in its region first, then its usual one; else the app\'s', () => {
  assert.equal(transcriptLocale('ru', supported, 'KR', 'ko-KR'), 'ru-RU')
  assert.equal(transcriptLocale('ja', supported, 'KR', 'ko-KR'), 'ja-JP')
  assert.equal(transcriptLocale('en', supported, 'GB', 'ko-KR'), 'en-GB', 'the Mac\'s own region')
  assert.equal(transcriptLocale('en', supported, 'KR', 'ko-KR'), 'en-US', 'the usual one')
  assert.equal(transcriptLocale('ko', supported, 'KR', 'ja-JP'), 'ko-KR', 'the sender\'s Korean over the app\'s Japanese')
  assert.equal(transcriptLocale('fr', supported, 'KR', 'ko-KR'), 'ko-KR', 'not recognized here: the app\'s')
  assert.equal(transcriptLocale(null, supported, 'KR', 'ru-RU'), 'ru-RU', 'unknown: the app\'s')
  assert.equal(transcriptLocale('ru', [], 'KR', 'ko-KR'), 'ko-KR', 'no list: the app\'s')
})

test('V228-3 the way: the window names the message, main reads its sender\'s texts here and asks the two helpers', () => {
  // #228 v3 (b228-voice-menu): the row and the message menu share one transcript store (voice-transcripts.tsx).
  const message = readFileSync('src/renderer/src/history/voice-transcripts.tsx', 'utf8'), preload = readFileSync('src/preload/index.ts', 'utf8')
  const main = readFileSync('src/main/index.ts', 'utf8'), session = readFileSync('src/main/accounts/session.ts', 'utf8')
  // #228 v3 (b228-voice-candidates): the call carries the language the person may have chosen.
  assert.match(message, /window\.morse\.transcribeVoice\(accountUid, bytes, chatId, message\.id, language\)/)
  assert.match(preload, /transcribeVoice: \(uid, bytes, chatId, messageId, language\) => ipcRenderer\.invoke\('morse:transcribe-voice', uid, bytes, chatId, messageId, language\)/)
  assert.match(main, /handle\('transcribe-voice', async \(uid, bytes, chatId, messageId, chosen\) => \{/)
  // #228 v3 (review 09:5x): the sender's texts, else the other side's (three apps alike).
  assert.match(main, /const texts = session\.voiceSpeakerTexts\(identifier\(chatId\), identifier\(messageId\)\)/)
  assert.match(main, /\[texts\.sender, texts\.others\]\.map\(sample => translator\.language\(speakerSample\(sample\)\)\.catch\(\(\) => null\)\)/)
  // #228 v3: the rule's language leads the candidates (transcriptCandidates), the app's locale when none is known.
  assert.match(main, /transcriptCandidates\(spoken, sender, others, appLanguage\(\), speech\.locales, speech\.region\)/)
  assert.match(main, /if \(!candidates\.length\) candidates\.push\(transcriptLocale\(spoken, speech\.locales, speech\.region, locale\(\)\)\)/)
  assert.match(session, /voiceSpeakerTexts\(chatId: string, messageId: string\): \{ sender: string\[\]; others: string\[\] \} \{/)
  assert.match(session, /if \(item\.senderId === voice\.senderId\) \{ if \(texts\.length < speakerTextLimit\) texts\.push\(item\.text\) \}/)
  const translate = readFileSync('native/morse-translate/main.swift', 'utf8'), media = readFileSync('native/morse-media/main.swift', 'utf8')
  assert.match(translate, /if op == "language" \{/)
  assert.match(translate, /if code == "kk", scriptLetterCounts\(text\)\.cyrillic > 0 \{ code = "ru" \}/)
  assert.match(media, /op == "speech-locales"/)
  assert.match(media, /SFSpeechRecognizer\.supportedLocales\(\)/)
})

// Review 14:4x (the three apps' rule): a voice message of one's own is written out in the app's language — only another's
// sender's texts are read.
test('V228-4 one\'s own voice message reads no texts: the app\'s language', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /if \(!voice \|\| voice\.senderId === this\.profile\.uid\) return none/)
})
