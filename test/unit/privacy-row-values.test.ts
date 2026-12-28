import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { privacyModes, privacyRuleText } from '../../src/shared/account-tools'

// P2 gaps-5 (review 11-28 17:4x night 3): the privacy page's «마지막 접속» and «전달된 메시지» rows say only what the rule
// is about, so what is chosen shows only inside the box. tdesktop's privacy rows carry the chosen value on the right —
// «Everybody», «My contacts», «Nobody», with the exceptions counted as «(-N, +M)» (PrivacyString,
// settings_privacy_security.cpp:124-145, the row AddButtonWithLabel :466-467) — and the row follows a saved change.

test('the value: the chosen audience, and the exceptions as (-never, +always) when there are any', () => {
  assert.equal(privacyRuleText({ mode: 'contacts', alwaysShareWith: [], neverShareWith: [] }), privacyModes.contacts)
  assert.equal(privacyRuleText({ mode: 'everybody', alwaysShareWith: [], neverShareWith: ['a', 'b'] }), `모두 (-2)`)
  // P2 gaps-29 (나): under «아무도 없음» a «항상 숨김» list does not apply, so the row leaves it out (tdesktop edit_privacy_box.cpp:700-711).
  assert.equal(privacyRuleText({ mode: 'nobody', alwaysShareWith: ['a'], neverShareWith: ['b', 'c'] }), `${privacyModes.nobody} (+1)`)
  assert.equal(privacyRuleText({ mode: 'contacts', alwaysShareWith: ['a', 'b', 'c'], neverShareWith: [] }), `${privacyModes.contacts} (+3)`)
})

test('the rows read it, and a saved box tells them to read again', () => {
  const settings = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(settings, /label=\{tr\('마지막 접속 시간'\)\} detail=\{lastSeenRule \?\? tr\('내 마지막 접속 시간을 볼 수 있는 사람'\)\}/)
  assert.match(settings, /label=\{tr\('전달된 메시지', \[\], 'privacy'\)\} detail=\{forwardsRule \?\? tr\('내 메시지를 전달할 때 내 계정을 연결할 수 있는 사람'\)\}/)
  const boxes = readFileSync('src/renderer/src/settings/security-boxes.tsx', 'utf8')
  assert.match(boxes, /export function usePrivacyRuleText\(accountUid: string, privacyKey: PrivacyKey\): string \| null \{/)
  assert.match(boxes, /privacySaved\.dispatchEvent\(new Event\(privacyKey\)\)/)
})
