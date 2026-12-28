import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import en from '../../src/shared/i18n/en.json'
import ja from '../../src/shared/i18n/ja.json'
import ru from '../../src/shared/i18n/ru.json'

// The one table of the first-run and account words for the three apps (marketing 12-23, text-bundle-0121): what the app
// says about a person's ID, their recovery code and signing out is true and the same on every device.
const read = (file: string) => readFileSync(`src/${file}`, 'utf8')
const tables = { en, ru, ja } as unknown as Record<string, Record<string, string>>

test('#597 what the app says of itself: nothing it does not do, no words only a developer knows', () => {
  const support = read('renderer/src/settings/support-boxes.tsx')
  for (const word of ['진짜 종단간 암호화', '진짜 프라이버시', '개인정보 없이 시작', '디바이스', '모두 0이에요', 'App Tracking Transparency']) assert.ok(!support.includes(word), word)
  for (const word of ['전화번호 없이 시작', '광고도 데이터 판매도 없어요', '계정마다 대화와 연락처가 따로예요', '내 키는 내 기기에만']) {
    assert.ok(support.includes(`tr('${word}')`), word)
    for (const [language, table] of Object.entries(tables)) assert.ok(table[word], `${language} ${word}`)
  }
})

test('#597 the recovery code: what it is for, and where it is found again', () => {
  const box = read('renderer/src/boxes/backup-code-box.tsx'), support = read('renderer/src/settings/support-boxes.tsx')
  assert.match(box, /tr\('이 코드를 안전한 곳에 보관하세요\. 기기를 잃어버리거나 로그아웃해도 이 코드로 다시 로그인할 수 있어요\.'\)/)
  assert.match(box, /tr\('이 코드가 없으면 계정을 되찾지 못할 수 있어요\. 지금 적어 두세요\.'\)/)
  assert.match(support, /tr\('휴대폰에 로그인돼 있으면, 휴대폰 앱의 설정 → 개인 계정 및 보안 → 복구 코드에서/)
})

test('#597 signing out says what goes, what stays and what opens the account again — once', () => {
  const again = '다시 로그인하려면'
  for (const file of ['renderer/src/settings/settings-box.tsx', 'renderer/src/window/lock-screen.tsx']) {
    const source = read(file)
    assert.match(source, /지워져요\. \{[01]\} 서버에 있는 대화는 남아요\.(?:\{0\})?\\n\\n다시 로그인하려면/, file)
    assert.equal(source.split(again).length, 2, file); assert.doesNotMatch(source, /signInAgainNote/, `${file}: the sentence has it`)
  }
  assert.match(read('renderer/src/window/lock-screen.tsx'), /tr\('이 컴퓨터에 저장된 모든 계정에서 로그아웃하고/)
  for (const [language, table] of Object.entries(tables)) {
    const long = Object.keys(table).filter(key => key.includes('서버에 있는 대화는 남아요') && key.includes(again))
    assert.equal(long.length, 2, language)
    for (const key of long) { assert.equal(table[key]!.split('\n\n').length, 2, language); assert.equal(table[key]!.includes('{0}'), key.includes('{0}'), language) }
    assert.ok(!Object.keys(table).some(key => key.includes('데스크탑') || /Morse [를로에](?:\s|서)/.test(key) && key.includes('엽니다')), language)
  }
})
