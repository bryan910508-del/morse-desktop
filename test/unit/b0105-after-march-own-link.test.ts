// Carried from the line after March (tests of 854651f34).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-80 P4: «자동 회원 탈퇴» sent each radio pressed at once; a failure left the new value shown, and two quick presses raced
// with no promise the last one won. tdesktop cancels the earlier request (api_self_destruct.cpp:52-62), iOS sends again until kept
// (MorsePrivacySettingsOutbox.swift:110). Now the radios are the box's own: the last choice counts, and its failure puts back the
// value last kept, in the box and on the settings row.

// P2 gaps-80 I2: one's own profile link, pressed with «비공개 모드» on, said «'{id}' 사용자를 찾을 수 없어요» — the server answers a
// private account not found, and the link was compared with this account only after that answer. tdesktop always opens one's own
// link as oneself (local_url_handlers.cpp:2143 resolve). Now this account's own ID opens its profile settings before any lookup.

test('G80-I2 one\'s own profile link opens one\'s profile, also in private mode', () => {
  const links = readFileSync('src/renderer/src/app/links.ts', 'utf8')
  assert.match(links, /const own = desktop\.value\?\.accounts\.find\(account => account\.uid === accountUid\)\?\.userId\n\s+if \(own && own\.toLowerCase\(\) === morseId\.toLowerCase\(\)\) \{ showSettingsBox\(accountUid, 'profile'\); return \}\n\s+if \(resolving === morseId\) return/)
})
