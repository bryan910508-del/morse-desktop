// Carried from the line after March (test of 257bf6980).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { notificationArrived } from '../../src/renderer/src/app/notification-open'
// P2 gaps-63 = gaps-62 1-1's rest: the one place main switched the account by itself is a pressed notification of another account — a voice message
// being recorded was thrown away unasked. Main now sends the open without switching; the window switches through the same guard as the accounts list
// (preventOrInvoke, main_domain.cpp:557-565), and the open waits for the account as before (notification-open.ts).
const read = (path: string): string => readFileSync(path, 'utf8')

test('a notification of another account switches through the guard of a held recording', () => {
  const main = read('src/main/index.ts')
  for (const name of ['openNotificationChat', 'openNotificationInquiry', 'openNotificationChannel']) {
    const at = main.indexOf(`function ${name}(`), body = main.slice(at, main.indexOf('\n}\n', at))
    assert.ok(at > 0, name)
    assert.doesNotMatch(body, /windowToAccount\(|accounts\.setActive\(/, `${name}: main does not switch by itself`)
    assert.doesNotMatch(body, /accounts\.active === owner/, `${name}: the open goes to the window whichever account it shows`)
  }
  const window = read('src/renderer/src/main.tsx')
  assert.match(window, /if \(event\.accountUid !== \(desktop\.value\?\.activeAccountUid \?\? null\)\) void preventOrInvoke\(open\)\n\s+else open\(\)/)
  assert.match(window, /if \(!next\.pending\) \{ openNotificationTarget\(next\.open, shown\); return \}\n\s+pendingNotification = next\.pending\n\s+void window\.morse\.authentication\.switchAccount\(event\.accountUid\)/)
})
test('answered after the account came by itself, it opens there; before, it waits for it', () => {
  const target = { kind: 'chat' as const, chatId: 'c' }
  assert.deepEqual(notificationArrived('b', 'b', target, 5), { open: target, pending: null })
  assert.deepEqual(notificationArrived('a', 'b', target, 5), { open: null, pending: { accountUid: 'b', target, at: 5 } })
})
