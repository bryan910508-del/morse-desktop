import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { favouriteStickerMenu, packStickerMenu, recentStickerMenu } from '../../src/renderer/src/history/sticker-actions'
import { executeUpload } from '../../src/main/storage/upload-table'
import type { MediaSendWire } from '../../src/shared/model'
import type { MenuEntry } from '../../src/renderer/src/ui/popup-menu'

// Review 11:4x S1 (reports/desktop/2026-11-19-silent-media.md §4): a sticker can go «무음 전송». tdesktop's sticker
// panel menu is SendMenu::FillSendMenu (chat_helpers/stickers_list_widget.cpp:2741-2746), whose first line is «Send
// without sound» (menu/menu_send.cpp:747-752 → SendOptions{ .silent = true }). The server takes isSilent for any kind
// (talky-shared/morse-message-authority.js:86).
const labels = (entries: (MenuEntry | false | null | undefined)[]) => entries.filter((entry): entry is MenuEntry => Boolean(entry) && 'label' in (entry as object)).map(entry => entry.label)
const item = { id: 'b'.repeat(64), kind: 'png' as const, size: 1, url: '' }
const pack = { id: 'set1', title: '팩', ownerUid: 'other', items: [] } as never
const packItem = { id: 'i1', kind: 'png', emoji: '' } as never

test('the sticker menus: «무음 전송» after «보내기» where a send can be silent, and it sends silently', () => {
  const sent: string[] = []
  const favourite = favouriteStickerMenu('me', item, () => sent.push('send'), () => sent.push('silent'))
  assert.deepEqual(labels(favourite), ['보내기', '무음 전송', '즐겨찾기에서 삭제'])
  assert.deepEqual(labels(recentStickerMenu('me', item, () => {}, true, () => {})), ['보내기', '무음 전송', '최근에서 삭제'])
  assert.deepEqual(labels(packStickerMenu('me', pack, packItem, () => {}, true, () => {})).slice(0, 2), ['보내기', '무음 전송'])
  ;(favourite.find(entry => entry && 'label' in entry && entry.label === '무음 전송') as MenuEntry).onSelect!()
  assert.deepEqual(sent, ['silent'])
  assert.deepEqual(labels(favouriteStickerMenu('me', item, () => {})), ['보내기', '즐겨찾기에서 삭제'], 'no silent line where it cannot go silently (an inquiry room)')
})

test('a new sticker upload may be silent: the queue keeps the flag', () => {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE reply_drafts (chat_id TEXT PRIMARY KEY, selection_id TEXT NOT NULL, message_id TEXT NOT NULL);
    CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT);
    CREATE TABLE upload_parts (intent_id TEXT NOT NULL, part_index INTEGER NOT NULL, descriptor TEXT NOT NULL, source BLOB NOT NULL, url TEXT, PRIMARY KEY(intent_id,part_index));`)
  const bytes = new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.alloc(64, 3)]))
  const sha = createHash('sha256').update(bytes).digest('hex')
  const wire: MediaSendWire = { id: 'S1', chatId: 'chat1', senderId: 'me', type: 'sticker', text: '', mediaUrl: '', isSilent: true, isEncrypted: false, protocolVersion: 3, mediaWidthPx: 512, mediaHeightPx: 512 }
  const upload = { id: 'S1', chatId: 'chat1', name: '스티커.png', kind: 'sticker' as const, size: bytes.byteLength, contentType: 'image/png', path: 'chat_media/chat1/S1.png', sha256: sha,
    md5: createHash('md5').update(bytes).digest('base64'), session: null }
  executeUpload(db, 'me', { kind: 'enqueue-attachment', request: { id: 'S1', chatId: 'chat1', senderId: 'me', caption: '', itemIds: ['S1'], reply: null, sticker: sha }, wire, parts: [{ upload, bytes }] })
  const row = db.prepare('SELECT wire FROM intents WHERE id=?').get('S1') as { wire: string }
  assert.equal((JSON.parse(row.wire) as MediaSendWire).isSilent, true)
})

test('the send goes silent all the way: the composer, IPC, the session and both sticker wires', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /window\.morse\.sendSticker\(accountUid, chatId, crypto\.randomUUID\(\), stickerId, binding, silent\)\); if \(forwardRef\.current\) void sendForward\(silent\)/)
  assert.match(compose, /window\.morse\.sendPackSticker\(accountUid, chatId, crypto\.randomUUID\(\), setId, itemId, binding, silent\)\); if \(forwardRef\.current\) void sendForward\(silent\)/)
  const index = readFileSync('src/main/index.ts', 'utf8')
  assert.match(index, /handle\('send-sticker', \(uid, chatId, id, stickerId, reply, silent\) => \{/)
  assert.match(index, /\.sendSticker\(identifier\(chatId\), identifier\(id\), stickerId, replyBinding\(reply\), silent === true\)/)
  assert.match(index, /\.sendPackSticker\(identifier\(chatId\), identifier\(id\), identifier\(setId\), itemId, replyBinding\(reply\), silent === true\)/)
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  assert.equal((outbox.match(/type: 'sticker', text: '', mediaUrl: '', isSilent: silent,/g) ?? []).length, 2, 'the reference and the bytes')
})
