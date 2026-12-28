import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { memberServiceText } from '../../src/shared/member-service'

// #1069 (the user 12-27 14:01 «권장대로해라», 2026-12-27-same-words-ask.png): one thing has one word on the three apps.
const words = Object.fromEntries(['en', 'ru', 'ja'].map(language => [language, JSON.parse(readFileSync(`src/shared/i18n/${language}.json`, 'utf8')) as Record<string, string>]))

test('#1069 the old words are in no line of the app', () => {
  // Those who take part in a channel's discussion are «참여자» on the phones too (review 12-27 14:26).
  const kept = '구독자 목록은 소유자와 관리자만 볼 수 있어요. 토론방에서는 참여자끼리 이름이 보여요.'
  for (const [language, lines] of Object.entries(words)) for (const line of Object.keys(lines)) if (line !== kept)
    assert.doesNotMatch(line, /참여자|그룹 주인|^수정됨$|^읽지 않은 메시지$|^받을 대화$|^캐시 최대 크기$|^블랙$|스티커 추천|^Enter로 보내기$|^(개인|그룹) 채팅$/, `${language}: ${line}`)
  assert.ok(typeof memberServiceText === 'function')
})
test('#1069 the new ones are said in the phones\' words in the other three languages', () => {
  const said: Record<string, [string, string, string]> = {
    '새 메시지\u0004divider': ['New messages', 'Новые сообщения', '未読メッセージ'], '알림 및 소리': ['Notifications & Sounds', 'Уведомления и звуки', '通知とサウンド'],
    '개인 대화\u0004notify': ['Private chats', 'Личные чаты', '個人チャット'], '그룹\u0004notify': ['Groups', 'Группы', 'グループ'], '자동으로 받을 대화': ['Download automatically in', 'Автозагрузка в', '自動ダウンロードするチャット'],
    '모두에게 고정\u0004label': ['Pinned for everyone', 'Закреплено для всех', '全員にピン留め'], '모두에게 고정': ['Pin for everyone', 'Закрепить для всех', '全員にピン留め'], '편집됨': ['edited', 'изменено', '編集済み']
  }
  for (const [line, [en, ru, ja]] of Object.entries(said)) assert.deepEqual([words.en![line], words.ru![line], words.ja![line]], [en, ru, ja], line)
  for (const line of ['순수 블랙', '최대 캐시 크기', '이모지로 스티커 제안', 'Enter로 전송', '{0}님이 이제 방장이에요', '멤버 {0}명']) for (const language of ['en', 'ru', 'ja']) assert.ok(words[language]![line], `${language}: ${line}`)
})
