import type Database from 'better-sqlite3-multiple-ciphers'
import { identifier } from '../../shared/validation'

export type MessageBookmarkCommand =
  | { kind: 'bookmarks-read'; chatId: string; all?: true }
  | { kind: 'bookmark-set'; chatId: string; messageId: string; on: boolean; all?: true }
  | { kind: 'bookmarks-restored'; chatId: string; restored: string; messageIds: string[] }

// #1182: which restore of a room had its pins put back on this device, so one taken down since is not put up again.
export const restoredPinTable = 'CREATE TABLE IF NOT EXISTS restored_pins (chat_id TEXT PRIMARY KEY, restored TEXT NOT NULL)'

// "나에게만 고정" (iOS MessageStore.isBookmarked with bookmarkOrder_{chat}): kept on this
// device only, in the order the messages were pinned. `all` (#906): one pinned for everyone in a room where that is not told
// to the other side; `scope` holds both ways a message can be pinned here (1: for me, 2: for everyone).
export function executeMessageBookmark(db: Database.Database, command: MessageBookmarkCommand): unknown {
  const chatId = identifier(command.chatId)
  if (command.kind === 'bookmarks-read') {
    const rows = db.prepare('SELECT message_id FROM message_bookmarks WHERE chat_id=? AND scope & ? ORDER BY created_at, message_id').all(chatId, command.all ? 2 : 1) as { message_id: string }[]
    return rows.map(row => identifier(row.message_id))
  }
  if (command.kind === 'bookmarks-restored') {
    if (!/^\d{1,12}:\d{1,9}$/.test(command.restored) || !Array.isArray(command.messageIds) || command.messageIds.length > 200) throw new Error('Invalid restored pins')
    const ids = command.messageIds.map(id => identifier(id))
    return db.transaction(() => {
      if ((db.prepare('SELECT restored FROM restored_pins WHERE chat_id=?').get(chatId) as { restored: string } | undefined)?.restored === command.restored) return false
      db.prepare('INSERT INTO restored_pins(chat_id,restored) VALUES(?,?) ON CONFLICT(chat_id) DO UPDATE SET restored=excluded.restored').run(chatId, command.restored)
      const put = db.prepare('INSERT INTO message_bookmarks(chat_id,message_id,created_at,scope) VALUES(?,?,?,2) ON CONFLICT(chat_id,message_id) DO UPDATE SET scope=scope|2'), now = Date.now()
      ids.forEach((id, at) => put.run(chatId, id, now + at))
      return true
    })()
  }
  const messageId = identifier(command.messageId), bit = command.all ? 2 : 1
  if (command.on) db.prepare('INSERT INTO message_bookmarks(chat_id,message_id,created_at,scope) VALUES(?,?,?,?) ON CONFLICT(chat_id,message_id) DO UPDATE SET scope=scope|excluded.scope').run(chatId, messageId, Date.now(), bit)
  else {
    db.prepare('UPDATE message_bookmarks SET scope=scope&~? WHERE chat_id=? AND message_id=?').run(bit, chatId, messageId)
    db.prepare('DELETE FROM message_bookmarks WHERE chat_id=? AND message_id=? AND scope=0').run(chatId, messageId)
  }
  return null
}
