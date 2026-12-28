import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-39 (reports/desktop/2026-12-14-p2-gaps-39.md) @ tdesktop 7.2.8.

// 2-1: «답장» chosen while editing ended the edit and dropped its words unasked. tdesktop keeps the edit and puts the reply into the
// draft behind it, shown once the edit is done (history_widget.cpp:10524-10535 — with _editMsgId, localDraft->reply only).
test('G39-2-1 a reply chosen while editing keeps the edit; the reply waits behind it', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  const start = widget.indexOf('const selectReply = useCallback('), body = widget.slice(start, start + 600)
  assert.doesNotMatch(body, /setEditing\(null\)/)
})

// 2-2 · 2-3: Esc cancelled the edit or reply only from the composer — from the history it closed the chat, the edit's words with it;
// and it took the reply off even with words typed, before a forward waiting. tdesktop's escape, from the field or the history
// (history_inner_widget.cpp:4368-4369 · history_widget.cpp:9254-9256), goes: the edit, then the forward, then the reply only while the
// field is empty, else back (history_widget.cpp:11024-11055).
// The review, 12-25 16:33: the reply first, words typed or not, as 0.241.63 did (EYES-12); from the history too, as here.
test('G39-2-2/3 Esc from the composer or the history: the edit, then the reply, then the forward, else back', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /const focus = document\.activeElement\s*if \(focus !== field\.current && focus !== document\.body && !focus\?\.closest\('\.history-scroll'\)\) return false/)
  assert.match(compose, /if \(reply\.selection\) \{ void cancelReply\(\); return true \}\s*if \(forward\) \{ void cancelForward\(\); return true \}\s*return false/)
})

// 3-1: the send menu read silent, when online, scheduled; tdesktop's reads silent, scheduled, when online (menu/menu_send.cpp:747-768) —
// in the composer, the files box and the forward box alike.
test('G39-3-1 the send menu: silent, then scheduled, then when online — in every place it opens', () => {
  for (const [file, schedule, online] of [
    ['src/renderer/src/history/compose.tsx', "label: scheduleLabel", "label: tr('온라인시 보내기')"],
    ['src/renderer/src/history/deferred-send.tsx', "{ label, icon: <Clock size={18} />", "label: tr('온라인시 보내기')"],
    ['src/renderer/src/boxes/share-box.tsx', "{ label, icon: <Clock size={18} />", "label: tr('온라인시 보내기')"]]) {
    const source = readFileSync(file, 'utf8')
    const silentAt = source.indexOf("label: tr('무음 전송')"), scheduleAt = source.indexOf(schedule, silentAt), onlineAt = source.indexOf(online, silentAt)
    assert.ok(silentAt >= 0 && scheduleAt > silentAt && onlineAt > scheduleAt, file)
  }
})
