import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { canSendSilently } from '../../src/shared/silent-send'

// Review 13:2x P2: tdesktop's send menu in Saved Messages is Type::Reminder (history_widget.cpp:6086-6094 `_peer->isSelf()`),
// and FillSendMenu adds «Send without sound» only for another type (menu/menu_send.cpp:747). The sticker panel, the files
// box and the send button all take that one sendMenuDetails(), so in Saved Messages none of them offers it.
test('Saved Messages has no «무음 전송»; any other chat or room has', () => {
  assert.equal(canSendSilently('me', 'memo_me'), false)
  assert.equal(canSendSilently('me', 'chat1'), true)
  assert.equal(canSendSilently('me', 'memo_other'), true, 'only this account\'s own')
})

test('every silent line asks: the send menu, the sticker panel, the files box, both voice bars and the set sheet', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /silentOk && \{ label: tr\('무음 전송'\), icon: <BellOff size=\{18\} \/>, onSelect: \(\) => \{ void send\(\{ silent: true \}\) \} \},/)
  assert.match(compose, /onClose=\{\(\) => setEntities\(false\)\} silent=\{silentOk\} \/>\}/)
  const box = readFileSync('src/renderer/src/boxes/send-files-box.tsx', 'utf8')
  assert.match(box, /\.\.\.\(canSendSilently\(accountUid, chatId\) \? \{ silent: true as const \} : \{\}\),\n\s*highQuality: true,/)
  const voice = readFileSync('src/renderer/src/history/voice-record.tsx', 'utf8')
  // Contract attach-schedule (11-21): the same line now also carries the queue's kind and time (attach-schedule.test.ts).
  // «무음 전송» in Saved Messages is left out by attachmentSendRows (canSendSilently), as before.
  assert.equal((voice.match(/if \(!sendAttempt\.current\) sendMenu\(event, accountUid, chatId, /g) ?? []).length, 2)
  assert.match(readFileSync('src/renderer/src/history/deferred-send.tsx', 'utf8'), /canSendSilently\(accountUid, chatId\) && \{ label: tr\('무음 전송'\)/)
  const sheet = readFileSync('src/renderer/src/history/sticker-pack-sheet.tsx', 'utf8')
  assert.match(sheet, /target && \(target\.kind === 'inquiry' \|\| canSendSilently\(accountUid, target\.chatId\)\) \? \(\) => send\(item, true\) : undefined/)
})

// Review 13:2x 1: the sheet sends where it was opened from (774e416); the main process's state no longer names a chat.
test('the sticker set state carries no chat of its own', () => {
  assert.doesNotMatch(readFileSync('src/shared/sticker-packs.ts', 'utf8'), /chatId/)
  const packs = readFileSync('src/main/accounts/sticker-packs.ts', 'utf8')
  assert.doesNotMatch(packs, /status: '\w+', chatId/)
  assert.match(packs, /async openPack\(setId: string\): Promise<void> \{/)
})
