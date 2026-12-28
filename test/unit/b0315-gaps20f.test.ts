import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { retrySeconds } from '../../src/shared/link-shown'

// P2 gaps-20 #12 (review 14:4x (나): «넣음» — a press is one try, no periodic probe) @42f8a36d4: while the chat list waits to listen
// again after an error (5 s doubling to a minute, link-state.ts listRetryDelay), the window said only «연결 중…». tdesktop says
// «Reconnect in {count} s...» with «Try now», which restarts the connection once when pressed (lng_reconnecting ·
// lng_reconnecting_try_now; window/window_connecting_widget.cpp:456-476 · :636-644).
test('G20F-1 the seconds left, rounded up, never under one', () => {
  assert.equal(retrySeconds(10_000, 4_100), 6)
  assert.equal(retrySeconds(10_000, 9_990), 1)
  assert.equal(retrySeconds(10_000, 12_000), 1)
})

test('G20F-2 main keeps when the list listens again, and «지금 시도» listens once now', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8'), main = readFileSync('src/main/index.ts', 'utf8'), preload = readFileSync('src/preload/index.ts', 'utf8')
  assert.match(session, /const delay = listRetryDelay\(this\.listAttempts\+\+\)\n\s*this\.listRetryAt = Date\.now\(\) \+ delay/)
  assert.match(session, /retryListNow\(\): void \{\n\s*if \(this\.closed \|\| this\.locked \|\| this\.status !== 'error' \|\| this\.listRetryAt === null\) return/)
  assert.match(session, /refresh\(\): void \{\n\s*if \(this\.closed\) return\n\s*this\.listRetryAt = null/)
  assert.match(main, /linkRetryAt: appLocked \|\| !active \? null : active\.linkRetryAt/)
  assert.match(main, /handle\('retry-link-now', uid => \{/)
  assert.match(preload, /retryLinkNow: uid => ipcRenderer\.invoke\('morse:retry-link-now', uid\)/)
})

test('G20F-3 the list\'s connection line counts down and offers «지금 시도» while it waits to listen again', () => {
  const list = readFileSync('src/renderer/src/dialogs/connection-bar.tsx', 'utf8'), css = readFileSync('src/renderer/src/styles/dialogs.css', 'utf8')
  assert.match(list, /tr\('\{0\}초 뒤 다시 연결…', \[retrySeconds\(retryAt, now\)\]\)/)
  assert.match(list, /onClick=\{\(\) => \{ void window\.morse\.retryLinkNow\(accountUid\)\.catch\(\(\) => \{\}\) \}\}>\{tr\('지금 시도'\)\}<\/button>/)
  assert.match(css, /\.dialogs-connection button \{ pointer-events: auto;/)
  for (const locale of ['en', 'ru', 'ja']) {
    const words = JSON.parse(readFileSync(`src/shared/i18n/${locale}.json`, 'utf8'))
    assert.ok(words['{0}초 뒤 다시 연결…'] && words['지금 시도'], locale)
  }
})
