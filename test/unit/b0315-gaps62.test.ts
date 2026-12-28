import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// P2 gaps-62 1-1 (gaps-41 V1 · ② «소리 없이 사라지는 것 0», review 01:0x): choosing another account or «계정 추가» while a voice
// message is held (locked or listened to) threw it away unasked — the window is drawn again for the account. tdesktop asks first
// (main/main_domain.cpp:557-565 maybeActivate → preventOrInvoke · settings_information.cpp:1043-1046). The same guard as a chat move.
test('G62-1-1 another account or «계정 추가» asks first while a voice message is held', () => {
  const list = readFileSync('src/renderer/src/window/accounts-list.tsx', 'utf8')
  assert.match(list, /else void preventOrInvoke\(\(\) => \{ void run\(\(\) => window\.morse\.authentication\.switchAccount\(state\.uid\), tr\('계정을 전환하지 못했습니다\.'\)\) \}\)/)
  assert.match(list, /if \(!state\.connected\) void preventOrInvoke\(\(\) => \{ void run\(\(\) => window\.morse\.authentication\.restoreSignIn\(state\.uid\), tr\('계정을 다시 연결하지 못했습니다\.'\)\) \}\)/)
  assert.match(list, /void preventOrInvoke\(\(\) => \{ void run\(\(\) => window\.morse\.authentication\.addAccount\(\), tr\('계정 추가를 시작하지 못했습니다\.'\)\) \}\)/)
})
