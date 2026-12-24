import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { inviteAddBackAnswer, inviteAddBackOf } from '../../src/shared/account-tools'

// Backlog #113 (marketing G7) Desktop (review 11-29 18:2x — 2-18; contracts/invite-mutual-contact.md §4): whoever made an
// invite link chooses whether the people who come in by it go into their contacts too — users/{uid}.privacy.inviteAddBack,
// written only through syncPrivacySettings (server 7eb330e2, index.js syncPrivacySettings :52-53), on when nothing is
// stored. A server before 1-19 does not know the field: it writes nothing and answers {ok, skipped: 'empty'} (8dffa83c
// :61-63) — the switch goes back and says so. Desktop gets no push, so the «… joined by your invite» notice (inviteJoined,
// §3) is the phones'; Telegram's «X joined Telegram» (messageActionContactSignUp) has no service line here either.
test('nothing stored is on; only false is off', () => {
  assert.equal(inviteAddBackOf(undefined), true)
  assert.equal(inviteAddBackOf(true), true)
  assert.equal(inviteAddBackOf(false), false)
})

test('a server that skipped the field has not taken it', () => {
  assert.equal(inviteAddBackAnswer({ ok: true }), 'done')
  assert.equal(inviteAddBackAnswer({ ok: true, skipped: 'empty' }), 'unsupported')
  assert.equal(inviteAddBackAnswer({}), 'done')
})

test('wired: read with the privacy, written through syncPrivacySettings alone, the switch on the privacy page', () => {
  const tools = readFileSync('src/main/api/account-tools.ts', 'utf8')
  assert.match(tools, /inviteAddBack: inviteAddBackOf\(privacy\.inviteAddBack === undefined \? undefined : boolField\(privacy, 'inviteAddBack'\)\)/)
  assert.match(tools, /result = await this\.call\('syncPrivacySettings', \{ inviteAddBack: value \}\)/)
  assert.doesNotMatch(tools, /inviteAddBack: \{ booleanValue/, 'never written straight to the user document')
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /handle\('set-invite-add-back', \(uid, value\) => \{/)
  const page = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(page, /<Toggle label=\{tr\('내 초대로 들어온 사람을 내 연락처에 더하기'\)\}/)
  assert.match(page, /if \(answer === 'unsupported'\) \{ setValue\(\{ \.\.\.current, inviteAddBack: !next \}\); controller\.toast\(tr\('서버가 아직 이 설정을 받지 않아요\. 나중에 다시 바꿔 주세요\.'\)\) \}/)
})
