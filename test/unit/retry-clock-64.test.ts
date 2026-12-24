import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { retryDelay } from '../../src/main/accounts/entry-wait'

// Review 22:3x (reports/desktop/2026-11-19-plan-sr10-p3-retry-count.md): R10's clock — a read cut while alive tried again
// with no count limit — keeps tdesktop's reconnect timer: 1 s, doubling, up to 64 s (mtproto/session_private.cpp:998-1006
// @42f8a36d4, `_retryTimeout *= 2` while below 64000). sr10 P3 (no count limit) is tdesktop's own and closes with no code.
test('R10 clock: 1 s doubling to 64 s, and 64 s from there', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 20].map(retryDelay), [1000, 2000, 4000, 8000, 16000, 32000, 64000, 64000, 64000])
})

// The watch's own backoff (its 30 s cap, decided 11-18) is another clock and stays as it is.
test('the watch backoff is not this clock', () => {
  assert.doesNotMatch(readFileSync('src/main/accounts/entry-wait.ts', 'utf8'), /Math\.min\(30000, 1000 \* 2 \*\* Math\.min\(tries, 5\)\)/)
})
