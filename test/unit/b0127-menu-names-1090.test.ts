import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// #1090 (the user 12-27 14:00 «권장대로해라», 2026-12-27-same-menus-ask.png 8 to 10): what one presses has one name on the three apps, and the question,
// the button and the answer after it say that name.
const read = (path: string): string => readFileSync(`src/${path}`, 'utf8')

test('#1090 «구독 취소», «전송 취소» and «편집» — the menu, its question and what is said after', () => {
  const info = read('renderer/src/channels/channel-info-panel.tsx'), menu = read('renderer/src/channels/post-menu.tsx')
  assert.match(info, /label=\{tr\('구독 취소'\)\} danger/)
  assert.match(menu, /confirm: tr\('구독 취소'\), danger: true/); assert.match(menu, /tr\('구독을 취소했습니다\.'\)/)
  for (const path of ['history/history-widget.tsx', 'channels/channel-inquiry-panel.tsx']) {
    const source = read(`renderer/src/${path}`)
    assert.match(source, /tr\('삭제'\) : tr\('전송 취소'\)/, path); assert.match(source, /\{ label: tr\('편집'\), icon: <Pencil/, path); assert.doesNotMatch(source, /label: tr\('수정'\)/, path)
  }
  assert.match(read('renderer/src/channels/channel-section.tsx'), /label: tr\('수정'\), icon: <Pencil/, 'a channel\'s post stays «수정» on the three apps')
  const all = ['renderer/src/history/compose.tsx', 'renderer/src/history/history-widget.tsx', 'renderer/src/channels/channel-inquiry-panel.tsx', 'renderer/src/channels/post-menu.tsx', 'renderer/src/app/channel-outcome.ts', 'renderer/src/app/channel-publish.ts', 'main/api/channel-membership.ts', 'main/accounts/session.ts'].map(read).join('\n')
  assert.doesNotMatch(all, /채널 나가기|채널에서 나[가갔]|보내기 취소|보내기를 취소|수정 취소|수정을 취소|메시지 수정'/)
  for (const language of ['en', 'ru', 'ja']) { const words = JSON.parse(read(`shared/i18n/${language}.json`)) as Record<string, string>
    for (const key of ['구독 취소', '구독을 취소했습니다.', '구독을 취소하지 못했습니다.', '구독 취소 결과를 확인하고 있습니다. 잠시 후 채널 목록을 확인해 주세요.', '전송 취소', '전송을 취소했습니다.', '편집', '편집 취소', '편집 저장', '편집을 취소할까요?', '메시지 편집\u0004one']) assert.ok(words[key], `${language}: ${key}`) }
})
