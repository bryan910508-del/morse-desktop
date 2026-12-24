import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { failureKind } from '../../src/main/platform/failure-kind'
import { ReadFailure } from '../../src/main/network/firestore-values'

// B621 (reports/desktop/2026-11-13-b621-plan.md, review 23:25): the low findings of self-review 3. L3 is recorded only.

test('L2: a read that failed at its token step never left, and the diagnostics say so', () => {
  // B612 turned the token step's network failure into ReadFailure('network', 'auth'); before, it was an
  // AuthenticationFailure, written as «not-sent auth/…». The request itself was never made either way.
  assert.deepEqual(failureKind(new ReadFailure('network', 'auth')), { delivery: 'not-sent', code: 'read/network/auth' })
  assert.deepEqual(failureKind(new ReadFailure('cancelled', 'auth')), { delivery: 'not-sent', code: 'read/cancelled/auth' })
  assert.equal(failureKind(new ReadFailure('network', '')).delivery, 'unknown', 'a read that may have reached the server stays unknown')
})

test('L4: an inquiry room orders messages of the same millisecond as the server and main do', () => {
  // markMorseInquiryRead compares ids of the same millisecond by code unit (lastReadMessageId >= id), as main's
  // inquiryReadTarget and newestFromOther do; the room drew them by localeCompare, so with mixed-case ids the lowest message
  // the window saw could be one main counted as older. tdesktop has one order for a history, the server's.
  const source = readFileSync('src/main/accounts/channel-inquiries.ts', 'utf8')
  // Self-review 4 D2 then made the milliseconds whole too (sr4-d2-read-order-ms.test.ts); the id stays by code unit.
  assert.match(source, /items\.sort\(\(a, b\) => wholeMs\(a\.createdAt\) - wholeMs\(b\.createdAt\) \|\| \(a\.id < b\.id \? -1 : a\.id > b\.id \? 1 : 0\)\)/)
  assert.doesNotMatch(source, /a\.id\.localeCompare\(b\.id\)/)
  assert.equal(['a', 'B'].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join(''), 'Ba', 'code units: upper case first, as the server')
})

test('L5 · L6: the room looks again when a message leaves and when a layer opens or closes; under a layer it shows nothing', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  // L6: tdesktop MainWindow::markingAsRead is false while a layer is shown (mainwindow.cpp:597-606, !_layer), as the chat's
  // visibleReadEnabled is (layers === 0). The room says it shows nothing then, and looks again once the layer closes.
  assert.match(panel, /const layers = useUi\(state => state\.layers\.length\)/)
  assert.match(panel, /const covered = layers > 0/)
  assert.match(panel, /if \(!covered\) for \(const row of element\.querySelectorAll<HTMLElement>\('\[data-inquiry-message\]'\)\)/)
  assert.match(panel, /const atBottom = !covered && !newerNow\.current && endReached\(element\.scrollHeight - element\.scrollTop - element\.clientHeight\)/)
  // L5 · L6: the effect runs again — and looks at once — when the count of messages or of layers changes.
  assert.match(panel, /\}, \[accountUid, requestId, inquiryId, shownReady, newest, items\.length, layers\]\)/)
})
