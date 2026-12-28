import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps 11-27 #7 (review 14:4x — Telegram's form): a photo, a video or a file on its way up is stopped from its own ring,
// as tdesktop's is: the medium's cancel handler while it uploads (history_view_photo.cpp:772-773 · :975-976,
// history_view_gif.cpp:856) → SessionController::cancelUploadLayer (window_session_controller.cpp:3189-3217), which asks
// «Cancel uploading?» and, on yes, takes the message away. Here a photo's or a video's ring is a button with ✕ while it goes up, and «업로드
// 취소» takes the message off its way as the menu's «전송 취소» does (discardOutgoing). The server's copy has no ring.

const message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
test('the ring is a button with ✕ while the medium goes up, and only when there is something to stop', () => {
  assert.match(message, /function SendingRing\(\{ value, className, label = tr\('업로드 중'\), onCancel \}: \{ value: number \| null; className\?: string; label\?: string; onCancel\?\(\): void \}\)/)
  assert.match(message, /if \(onCancel\) return <button type="button" className=\{`\$\{classes\} cancel`\} aria-label=\{tr\('업로드 취소'\)\} onClick=\{event => \{ event\.stopPropagation\(\); onCancel\(\) \}\}>\{circle\}<X size=\{18\} aria-hidden="true" \/><\/button>/)
  assert.match(message, /const ring = local\?\.going(?: && !albumRings)? \? <SendingRing value=\{local\.progress\} className="over-media" onCancel=\{local\.cancel\} \/> : null/)
  // A file's ring sits inside the file's own button (a button cannot hold one); #496: that button is the cancel.
  assert.match(message, /local\?\.going \? <><SendingRing value=\{local\.progress\} \/>\{stop && <X size=\{16\} className="file-message-stop" \/>\}<\/> : <FileIcon/)
  assert.match(message, /const sending = local \? \{ progress: sendingProgress\(local\.progress\), going, (?:upload: local\.progress, )?(?:bytes: [^\n]*?, )?cancel: going && props\.outgoing\?\.onCancel \? \(\) => props\.outgoing!\.onCancel!\(local\) : undefined \} : undefined/)
  assert.match(message, /export interface OutgoingRow \{ item: LocalOutgoing; onMenu\(item: LocalOutgoing, point: \{ x: number; y: number \}\): void; onCancel\?\(item: LocalOutgoing\): void \}/)
  const css = readFileSync('src/renderer/src/styles/history.css', 'utf8')
  assert.match(css, /\.sending-ring\.cancel \{[^}]*pointer-events: auto[^}]*cursor: pointer/)
})

// #551 (12-22): the question says what happens — the send stops and the message goes from everyone.
test('a press asks first, as tdesktop\'s cancelUploadLayer does, then takes the message off its way', () => {
  assert.match(widget, /outgoing=\{\{ item: entry\.item, onMenu: openLocalMenu, onCancel: cancelUpload \}\}/)
  assert.match(widget, /const cancelUpload = useCallback\(\(item: LocalOutgoing\) => \{\n\s+if \(isPressedItem\(item\)\) return\n\s+void confirmBox\(\{ text: tr\('전송을 취소하고 모두에게서 지울까요\?'\), confirm: tr\('전송 취소'\), cancel: tr\('계속 올리기'\) \}\)\.then\(yes => \{\n\s+if \(yes\) void window\.morse\.discardOutgoing\(accountUid, chatId, item\.id\)\.catch\(reason => controller\.toast\(errorText\(reason, tr\('처리하지 못했습니다\.'\)\), 'error'\)\)/)
  for (const file of ['src/shared/i18n/en.json', 'src/shared/i18n/ru.json']) {
    const words = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>
    for (const key of ['전송을 취소하고 모두에게서 지울까요?', '전송 취소', '계속 올리기', '업로드 취소']) assert.ok(words[key], `${file}: ${key}`)
  }
})
