import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { DirectStartMemory, directStartAnswer } from '../../src/shared/account-tools'

// #173 preview lock (review 12-03 12:1x ⑦; contracts/message-privacy.md §3 · 덧 12:0x — Telegram locks the field before a
// send, TA ChatActivity users.getIsPremiumRequiredToContact): opening a 1:1 not made yet with someone outside this
// account's contacts asks canStartDirect({peerUid}) once; the answer is kept 30 minutes; a failure or an unknown answer
// locks nothing (the send-time refusal stays the back way) and is asked again after a minute. The server has no
// callable yet: these tests answer as it will.
test('P-1 the answer: open, refused for the rule, anything else unknown', () => {
  assert.equal(directStartAnswer({ ok: true }), 'open')
  assert.equal(directStartAnswer({ ok: false, reason: 'MESSAGE_PRIVACY' }), 'refused')
  assert.equal(directStartAnswer({ ok: false, reason: 'OTHER' }), 'unknown')
  assert.equal(directStartAnswer({}), 'unknown')
  assert.equal(directStartAnswer(null), 'unknown')
})

test('P-2 kept 30 minutes; an unknown answer only a minute', () => {
  let clock = 0
  const memory = new DirectStartMemory(() => clock)
  memory.set('a', 'refused'); memory.set('b', 'unknown')
  clock = 59_000
  assert.equal(memory.get('a'), 'refused'); assert.equal(memory.get('b'), 'unknown')
  clock = 61_000
  assert.equal(memory.get('b'), null, 'asked again')
  clock = 29 * 60_000; assert.equal(memory.get('a'), 'refused')
  clock = 31 * 60_000; assert.equal(memory.get('a'), null)
})

test('P-3 wired: asked only for a 1:1 not made yet with someone outside the contacts; the field locks only on «refused»', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /async directStart\(chatId: string\): Promise<DirectStart>/)
  assert.match(session, /const peerUid = this\.delivery\.pendingPeer\(chatId\)\n\s+if \(!peerUid \|\| this\.contacts\.mutual\(peerUid\)\) return 'open'/)
  assert.match(session, /callMorseFunction\(this\.credentials, 'canStartDirect', \{ peerUid \}/)
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /handle\('direct-start', \(uid, chatId\) => screenLocked \? 'unknown' : /)
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /startRefused \? tr\('이 사람은 연락처에 있는 사람에게서만 새 메시지를 받아요\.'\)/)
  assert.match(compose, /&& !startRefused/)
})
