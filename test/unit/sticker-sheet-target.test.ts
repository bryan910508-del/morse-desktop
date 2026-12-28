import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { stickerSheetOpen, stickerSheetSend, type StickerSheetTarget } from '../../src/renderer/src/history/sticker-sheet-target'

// Review 12:5x (reports/desktop/2026-11-19-sticker-sheet-target.md «덧»): the sticker set sheet sends where it was opened
// from, as tdesktop's StickerSetBox sends into the peer of the controller it was shown for — a chat, or a 1:1 inquiry room
// (its own send, inquiryStickerRequest, silent included). Once that place is gone (the room left, the account changed),
// the sheet sends nowhere.
const chat: StickerSheetTarget = { kind: 'chat', chatId: 'chat1' }
const inquiry: StickerSheetTarget = { kind: 'inquiry', requestId: '7c9e6679-7425-40de-944b-e07fc1f90ae7', inquiryId: 'ch1_sub1' }

test('the sheet sends only while the place it was opened from is still open, in the same account', () => {
  const here = (chatId: string | null, thread: string | null, active = 'me') => ({ chatId, inquiryThread: thread, activeAccountUid: active })
  assert.equal(stickerSheetOpen(chat, 'me', here('chat1', null)), true)
  assert.equal(stickerSheetOpen(chat, 'me', here('chat2', null)), false, 'another chat now')
  assert.equal(stickerSheetOpen(chat, 'me', here(null, 'ch1_sub1')), false, 'an inquiry room now')
  assert.equal(stickerSheetOpen(inquiry, 'me', here(null, 'ch1_sub1')), true)
  assert.equal(stickerSheetOpen(inquiry, 'me', here(null, 'ch1_sub2')), false, 'another room now')
  assert.equal(stickerSheetOpen(inquiry, 'me', here('chat1', null)), false, 'a chat now')
  assert.equal(stickerSheetOpen(chat, 'me', here('chat1', null, 'other')), false, 'the account changed')
  assert.equal(stickerSheetOpen(null, 'me', here('chat1', null)), false, 'opened from nowhere that sends')
})

test('a chat\'s sheet sends into that chat; a room\'s into that room, through the room\'s own send, silent with it', async () => {
  const calls: unknown[][] = []
  const morse = {
    sendPackSticker: async (...args: unknown[]) => { calls.push(['chat', ...args]) },
    sendInquiryPackSticker: async (...args: unknown[]) => { calls.push(['inquiry', ...args]); return 'queued' as const }
  }
  await stickerSheetSend(morse, 'me', chat, 'set1', 'i1', true)
  await stickerSheetSend(morse, 'me', inquiry, 'set1', 'i1', true)
  await stickerSheetSend(morse, 'me', inquiry, 'set1', 'i2', false)
  assert.equal(calls[0]![0], 'chat'); assert.deepEqual([calls[0]![1], calls[0]![2], calls[0]![4], calls[0]![5], calls[0]![6], calls[0]![7]], ['me', 'chat1', 'set1', 'i1', null, true])
  const room = calls[1]![2] as Record<string, unknown>
  assert.equal(calls[1]![0], 'inquiry'); assert.deepEqual([room.requestId, room.inquiryId, room.silent, calls[1]![3], calls[1]![4]], [inquiry.requestId, 'ch1_sub1', true, 'set1', 'i1'])
  assert.match(String(room.messageId), /^[0-9A-F-]{36}$/, 'a client message id, as the room\'s send takes')
  assert.equal('silent' in (calls[2]![2] as object), false)
})

test('every way into the sheet says where it was opened from', () => {
  const sheet = readFileSync('src/renderer/src/history/sticker-pack-sheet.tsx', 'utf8')
  assert.match(sheet, /export function showStickerPackSheet\(accountUid: string, chatId: string, messageId: string, version: string, target: StickerSheetTarget \| null\): void \{/)
  assert.match(sheet, /export function showStickerPackSheetById\(accountUid: string, setId: string, target: StickerSheetTarget \| null\): void \{/)
  assert.doesNotMatch(sheet, /state\.chatId/, 'not the main process\'s selected chat any more')
  const message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(message, /const target = useContext\(StickerSheetPlace\) \?\? \{ kind: 'chat' as const, chatId \}/)
  const inquiryPanel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(inquiryPanel, /<StickerSheetPlace\.Provider value=\{sheetPlace\}>/)
  assert.match(inquiryPanel, /<EntityPanel accountUid=\{accountUid\} (?:open=\{entities\} )?place=\{sheetPlace\}/)
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /<EntityPanel accountUid=\{accountUid\} (?:open=\{entities\} )?place=\{\{ kind: 'chat', chatId \}\}/)
})
