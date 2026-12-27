import type Database from 'better-sqlite3-multiple-ciphers'
import { identifier } from '../../shared/validation'

// #179: what this device has played and the server has not been told yet (main/messaging/content-read.ts), kept so a
// restart or a lost line still tells it — the device first, as tdesktop marks the item before its request goes
// (history_item.cpp:1959-1975 · api markContentsRead). A thousand at most; the oldest go first.
export type ContentReadCommand =
  | { kind: 'content-read-list' }
  | { kind: 'content-read-add'; chatId: string; messageId: string; at: number }
  | { kind: 'content-read-done'; chatId: string; messageId: string }
export interface StoredContentRead { chatId: string; messageId: string; at: number }
export const contentReadRowsMax = 1000

export function executeContentRead(db: Database.Database, command: ContentReadCommand): unknown {
  if (command.kind === 'content-read-list') {
    const rows = db.prepare('SELECT chat_id, message_id, at FROM content_reads ORDER BY at, rowid').all() as { chat_id: string; message_id: string; at: number }[]
    return rows.flatMap(row => { try { return [{ chatId: identifier(row.chat_id), messageId: identifier(row.message_id), at: row.at }] } catch { return [] } })
  }
  const chatId = identifier(command.chatId), messageId = identifier(command.messageId)
  if (command.kind === 'content-read-done') { db.prepare('DELETE FROM content_reads WHERE chat_id=? AND message_id=?').run(chatId, messageId); return null }
  if (!Number.isSafeInteger(command.at) || command.at < 0) throw new Error('Invalid content read')
  db.prepare('INSERT INTO content_reads(chat_id,message_id,at) VALUES(?,?,?) ON CONFLICT(chat_id,message_id) DO NOTHING').run(chatId, messageId, command.at)
  db.prepare('DELETE FROM content_reads WHERE rowid IN (SELECT rowid FROM content_reads ORDER BY at DESC, rowid DESC LIMIT -1 OFFSET ?)').run(contentReadRowsMax)
  return null
}
