import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as presence from '../../src/shared/presence'

// Review 12-01 03:2x ① (#78, contracts/last-seen-reciprocity.md §3-1 · §4 · 덧): once the server hides a person's exact
// status because this viewer hides their own (switch app_config/last_seen_reciprocity), the copy keeps one of today's
// rough values and adds `m: 1` — no new `s`. Desktop reads it as tdesktop reads user status by_me (data_user.cpp:132-144:
// Recently / WithinWeek / WithinMonth carry hiddenByMe; Empty — a long time ago, the blocked one — never does): the line
// is the same, and a profile offers «내 마지막 접속 보이기» while the person is not online (info_profile_top_bar.cpp:3214-
// 3238, no Premium in Morse). A copy without `m` (today's server, or the switch off) reads exactly as before.
const byMe = (presence as unknown as { hiddenByMe?(value: presence.PeerPresence | null | undefined): boolean }).hiddenByMe

test('L-1 a rough value with m: 1 is hidden by me, and reads the same line', () => {
  assert.equal(typeof byMe, 'function', 'hiddenByMe')
  for (const s of ['hidden', 'lastWeek', 'lastMonth'] as const) {
    const value = presence.peerPresence({ s, m: 1 })
    assert.equal(byMe!(value), true, s)
    assert.deepEqual(presence.presenceText(value), presence.presenceText({ s }), s)
  }
})

test('L-2 a copy without m is as before', () => {
  for (const raw of [{ s: 'hidden' }, { s: 'lastWeek' }, { s: 'present', t: 1700000000 }, { s: 'online' }, { s: 'hidden', m: 0 }, { s: 'hidden', m: true }]) {
    const value = presence.peerPresence(raw)
    assert.equal(byMe!(value), false, JSON.stringify(raw))
    assert.equal('m' in value, false, JSON.stringify(raw))
  }
})

test('L-3 the blocked one (a long time ago) and an exact status are never hidden by me', () => {
  for (const raw of [{ s: 'longTimeAgo', m: 1 }, { s: 'online', m: 1 }, { s: 'present', t: 1700000000, m: 1 }, { s: 'none', m: 1 }, { s: 'other', m: 1 }])
    assert.equal(byMe!(presence.peerPresence(raw)), false, JSON.stringify(raw))
})

test('L-4 the profile offers to show my last seen, and the last seen box says what hiding it does', () => {
  const info = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  assert.match(info, /const lastSeenByMe = useHiddenByMe\(uid\)/)
  assert.match(info, /\{lastSeenByMe && <button type="button" className="button flat info-last-seen" onClick=\{\(\) => showPrivacyRuleBox\(accountUid, 'lastSeen'\)\}>\{tr\('내 마지막 접속 보이기'\)\}<\/button>\}/)
  const boxes = readFileSync('src/renderer/src/settings/security-boxes.tsx', 'utf8')
  assert.match(boxes, /lastSeen: \{ title: tr\('마지막 접속 시간'\), header: tr\('내 마지막 접속 시간을 볼 수 있는 사람'\), saved: tr\('마지막 접속 공개 범위를 저장했습니다\.'\),\s*warning: tr\('마지막 접속을 숨기면 다른 사람의 마지막 접속도 볼 수 없어요\.'\)/)
  for (const lang of ['en', 'ru']) {
    const words = JSON.parse(readFileSync(`src/shared/i18n/${lang}.json`, 'utf8')) as Record<string, string>
    for (const key of ['내 마지막 접속 보이기', '마지막 접속을 숨기면 다른 사람의 마지막 접속도 볼 수 없어요.']) assert.ok(words[key], `${lang}: ${key}`)
  }
})
