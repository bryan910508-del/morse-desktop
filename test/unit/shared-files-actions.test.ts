import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// backlog #76 (P2 gaps 11-27 second round ⑩, review 19:0x): a file in the chat info's «파일» tab behaves as the file in
// the chat does, as tdesktop's shared files list (overview/overview_layout.cpp:1360-1400 — the row's press is the
// document's own open/download (DocumentOpenClickHandler, _namel), its status the size (FileStatusSizeReady) and the
// date; info/media/info_media_list_widget.cpp:1480-1545 — the menu has «Go To Message» (lng_context_to_msg) and, for a
// file that is here, «Show in Folder»). One press rule for both: the bubble's (history_view_document.cpp:1455-1463).
const read = (file: string): string => readFileSync(file, 'utf8')

test('the bubble\'s press — fetch, stop, open — is one hook the files tab uses too', () => {
  const message = read('src/renderer/src/history/message.tsx')
  assert.match(message, /export function useFilePress\(accountUid: string, chatId: string, message: ChatMessage, part: NonNullable<ChatMessage\['attachments'\]>\[number\], onOpen: \(message: ChatMessage, index: number\) => void, register = true\)/)
  assert.match(message, /const \{ file, press, status, total \} = useFilePress\(accountUid, chatId, message, part, onOpen\)/)
  const tab = read('src/renderer/src/info/shared-media.tsx')
  assert.match(tab, /const \{ file, press, status, total \} = useFilePress\(accountUid, chatId, message, part, onOpen, false\)/)
})

test('the row: the press, the ring while it comes, its size with who and when', () => {
  const tab = read('src/renderer/src/info/shared-media.tsx')
  assert.match(tab, /<SharedFileRow key=\{`\$\{hit\.id\}:\$\{part\.index\}`\}/)
  assert.match(tab, /onClick=\{press\}/)
  assert.match(tab, /<small className="ellipsis">\{status\} · \{sender\} · \{dialogTime\(positionMilliseconds\(position\)\)\}<\/small>/)
  assert.match(tab, /file\?\.state === 'loading' \? <><SendingRing/)
})

test('the row\'s menu: go to the message, and show in folder once the file is here', () => {
  const tab = read('src/renderer/src/info/shared-media.tsx')
  assert.match(tab, /onContextMenu=\{event => \{ event\.preventDefault\(\); popupMenu\.open\(\{ x: event\.clientX, y: event\.clientY \}, \[/)
  assert.match(tab, /\{ label: tr\('메시지로 이동'\), icon: <MessageSquare size=\{18\} \/>, onSelect: onJump \}/)
  assert.match(tab, /showInFolderItem\(accountUid, chatId, message, part\.index, file\?\.state === 'ready'\)/)
  const widget = read('src/renderer/src/history/history-widget.tsx')
  assert.match(widget, /export function showInFolderItem\(accountUid: string, chatId: string, message: ChatMessage, index: number, ready = fileReady\(chatId, message\.id, index\)\)/)
  for (const file of ['src/shared/i18n/en.json', 'src/shared/i18n/ru.json']) assert.ok((JSON.parse(read(file)) as Record<string, string>)['메시지로 이동'], file)
})
