// Carried from the line after March (tests of f85425014).
import assert from 'node:assert/strict'
import { test } from 'node:test'
// P2 gaps-63 = gaps-61 3-2 (review «59 P2 다음»): «읽지 않음으로 표시» on the chat open beside the list showed an error toast —
// main refuses to mark the open chat (it would be read straight back). tdesktop marks it and closes the chat
// (window_peer_menu.cpp:707-739 · history_widget.cpp:4747-4753). The chat closes first; the mark goes once its history
// has told main it closed (or after a bound, so the menu never hangs).
test('G63-3-2 history-closing: the mark waits for the open chat to tell main it closed, and never longer than the bound', async () => {
  const closing = await import('../../src/renderer/src/history/history-closing')
  let told = false
  const waited = closing.afterHistoryClosed('a', 'c1', 1000).then(() => told)
  closing.historyClosing('a', 'c1', Promise.resolve().then(() => { told = true }))
  assert.equal(await waited, true, 'waits for the close IPC itself')
  const start = Date.now()
  await closing.afterHistoryClosed('a', 'c2', 30)
  assert.ok(Date.now() - start >= 25, 'a chat that never closes gives up at the bound')
  const { readFileSync } = await import('node:fs')
  const history = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(history, /historyClosing\(accountUid, chatId, window\.morse\.closeHistory\(accountUid, chatId, bottom\.current \? null : placeNow\.current\)\.catch\(\(\) => \{\}\)\)/)
  const list = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(list, /onSelect: \(\) => \{ if \(!unread && selected === dialog\.id\) void preventOrInvoke\(\(\) => \{ const closed = afterHistoryClosed\(accountUid, dialog\.id\); controller\.closeChat\(\); void closed\.then\(\(\) => setUnread\(accountUid, dialog, true\)\) \}\); else void setUnread\(accountUid, dialog, !unread\) \}/)
})
