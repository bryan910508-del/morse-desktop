import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// #183 direction, review 12-05 00:5x ③ (three apps alike — Android 1035 · iOS 1.0.28): three more screens promised what cannot be
// bought — Premium has no purchase (iOS MorseFeatureFlags.premiumPurchaseUIEnabled = false) — the help center's answer «Morse+ 사용자는
// 4개», the feature guide's «Morse+: 계정 4개» and the pin limit box's «프리미엄으로 업그레이드하면». They now say what holds: two accounts
// on one device; the pin limit as it is.
const support = readFileSync('src/renderer/src/settings/support-boxes.tsx', 'utf8')
const pins = readFileSync('src/renderer/src/history/pinned-bar.tsx', 'utf8')
const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')) as Record<string, string>
const ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8')) as Record<string, string>

test('OP-1 no screen promises a paid tier: the help answer, the feature guide and the pin limit box', () => {
  for (const word of ['Morse+', '무료 사용자는', '무료: 계정', '프리미엄으로 업그레이드', '더 많이 고정하려면 프리미엄'])
    assert.ok(!support.includes(word) && !pins.includes(word), word)
  assert.match(support, /a: tr\('설정 → 계정 → 계정 추가에서 다른 계정을 연결할 수 있어요\. 한 기기에 계정은 두 개까지예요\./)
  assert.match(support, /bullets: \[tr\('한 기기에 계정 두 개까지'\),/)
  assert.match(pins, /<Box title=\{tr\('메시지 고정'\)\}/)
})

test('OP-2 the new words are in English and Russian', () => {
  for (const key of ['한 기기에 계정 두 개까지', '설정 → 계정 → 계정 추가에서 다른 계정을 연결할 수 있어요. 한 기기에 계정은 두 개까지예요. 설정 화면을 두 번 탭하면 빠르게 전환할 수 있어요.'])
    assert.ok(en[key] && ru[key], key)
})
