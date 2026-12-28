import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { transcriptCandidates } from '../../src/shared/voice-transcript-locale'

// backlog #228 v3 (review 12-07 09:5x, the three apps alike — iOS 7160c1e4 MorseVoiceTranscriptLocale.candidates ·
// transcriptLanguageTexts, Android 963a8fe3): the candidates are the rule's language, then the sender's texts', the other
// side's (the room's others, neither the sender nor this account), the app's, then ko · ru · en · ja; the rule itself is the
// sender's texts, else the other side's, else the app's. «다른 언어로 텍스트 변환» sits in the message's own menu right after
// «번역», for a voice message already written out and outside secret chats, with a sound-bars icon drawn here (a waveform, not
// a speaker); ru says it short, «На другом языке» (contracts/voice-transcript-language-draft.md, marketing's short line).

test('VC-6 the other side\'s language comes after the sender\'s and before the app\'s', () => {
  const supported = ['ko-KR', 'ru-RU', 'en-US', 'ja-JP']
  assert.deepEqual(transcriptCandidates('ko', 'ko', 'ja', 'en', supported, 'US'), ['ko-KR', 'ja-JP', 'en-US', 'ru-RU'])
  assert.deepEqual(transcriptCandidates('ru', null, 'ru', 'ko', supported, null), ['ru-RU', 'ko-KR', 'en-US', 'ja-JP'])
  assert.deepEqual(transcriptCandidates(null, null, null, 'en', ['en-US', 'ko-KR'], null), ['en-US', 'ko-KR'])
})

test('VC-7 the other side\'s texts are read too: the rule is the sender\'s language, else theirs', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /voiceSpeakerTexts\(chatId: string, messageId: string\): \{ sender: string\[\]; others: string\[\] \}/)
  assert.match(session, /else if \(item\.senderId !== this\.profile\.uid && others\.length < speakerTextLimit\) others\.push\(item\.text\)/)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /const spoken = sender \?\? others/)
  assert.match(main, /transcriptCandidates\(spoken, sender, others, appLanguage\(\), speech\.locales, speech\.region\)/)
})

test('VC-8 «다른 언어로 텍스트 변환» is in the message menu after «번역» — a written-out voice message, outside secret chats', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  // #927 (12-25): the rows stand in the phones' one order — «번역», «다른 언어로 번역», then this.
  assert.match(widget, /translate,\n\s+translateOther: otherLanguage,\n\s+transcribe: voiceTranscriptMenuEntry\(accountUid, chatId, message, owner\?\.kind\),/)
  const store = readFileSync('src/renderer/src/history/voice-transcripts.tsx', 'utf8')
  assert.match(store, /if \(message\.kind !== 'voice' \|\| roomKind === 'secret' \|\| message\.encrypted \|\| transcripts\.get\(key\)\?\.status !== 'ok'\) return null/)
  assert.match(store, /label: tr\('다른 언어로 텍스트 변환'\), icon: <SoundBars size=\{18\} \/>/)
  // The transcript itself has no menu of its own any more: a right click there opens the message's.
  assert.doesNotMatch(readFileSync('src/renderer/src/history/message.tsx', 'utf8'), /transcript\.menu/)
})

test('VC-9 the icon is sound bars drawn here, and ru says it short', () => {
  const store = readFileSync('src/renderer/src/history/voice-transcripts.tsx', 'utf8')
  assert.match(store, /export function SoundBars\(\{ size \}: \{ size: number \}\)/)
  assert.match(store, /<path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10\.5v3" \/>/)
  assert.equal(JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8'))['다른 언어로 텍스트 변환'], 'На другом языке')
  assert.equal(JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8'))['다른 언어로 텍스트 변환'], 'Transcribe in another language')
})
