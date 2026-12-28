// 0.241.67 (reports/desktop/2026-12-27-wrong-labels-desktop.md): words that said something other than what the button or the line does, as the phones have them now.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { setLanguage, tr } from '../../src/shared/i18n'

const said = (language: 'ko' | 'en' | 'ru' | 'ja', key: string, args: unknown[] = [], context?: string): string => { setLanguage(language); try { return tr(key, args, context) } finally { setLanguage('ko') } }
test('Russian: what the reminder, the reason, the setting and the note mean', () => {
  const expected: [string, unknown[], string][] = [['일정 시작 시각', [], 'В момент начала'], ['괴롭힘/욕설', [], 'Травля/оскорбления'], ['전체번역', [], 'Переводить все'], ['전체번역 끄기', [], 'Не переводить все'],
    ['마지막 접속 시간', [], 'Время последней активности'], ['압축', [], 'Сжатое'], ['{0}님을 연락처에 추가했습니다.', ['Анна'], 'Контакт добавлен: Анна.'], ['{0}님을 내보냈습니다.', ['Анна'], 'Удаление из группы: Анна.'],
    ['{0}에게 답장', ['Анна'], 'Ответ: Анна'], ['{0}님에게 답장', ['Анна'], 'Ответ: Анна'], ['{0}에게 답글', ['Анна'], 'Ответ: Анна'], ['📢 [{0}] 채널을 공유했어요\n{1}', ['Morse', 'x'], '📢 Канал [Morse]\nx']]
  for (const [key, args, words] of expected) assert.equal(said('ru', key, args), words, key)
  const ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8')) as Record<string, string>
  for (const [key, mark] of [['메시지가 {0} 후 삭제됨', 0], ['이 대화의 새 메시지는 {0} 뒤 자동으로 삭제돼요.', 0], ['{0}님이 모든 메시지를 {1} 후 자동 삭제로 설정했어요.', 1], ['{0}님이 본인이 보낸 메시지만 {1} 후 자동 삭제로 설정했어요.', 1]] as const) assert.match(ru[key]!, new RegExp(`: \\{${mark}\\}\\.?$`), `${key}: «через» would need another case for a week`)
})
test('a card of a channel is not a command to share it, and a chosen quality is not a command to compress', () => {
  assert.deepEqual((['en', 'ru', 'ja'] as const).map(language => said(language, '📢 채널 공유')), ['📢 Shared channel', '📢 Канал', '📢 共有されたチャンネル'])
  assert.equal(said('en', '압축'), 'Compressed')
})
test('«확인» that starts something says so; the one that only closes stays OK; Korean is one word', () => {
  const all = (context?: string) => (['ko', 'en', 'ru', 'ja'] as const).map(language => said(language, '확인', [], context))
  assert.deepEqual(all(), ['확인', 'OK', 'ОК', 'OK']); assert.deepEqual(all('check'), ['확인', 'Check', 'Проверить', '確認']); assert.deepEqual(all('next'), ['확인', 'Continue', 'Продолжить', '続ける'])
  const count = (file: string, words: string): number => readFileSync(`src/renderer/src/${file}`, 'utf8').split(words).length - 1
  for (const file of ['app/channel-publish.ts', 'history/message-overlay.ts', 'settings/passcode-boxes.tsx', 'window/lock-screen.tsx']) assert.equal(count(file, "tr('확인', [], 'check')"), 1, file)
  assert.deepEqual([count('settings/two-step-box.tsx', "tr('확인', [], 'next')"), count('settings/two-step-box.tsx', "tr('확인')")], [3, 0], 'as both phones')
})
