import type Database from 'better-sqlite3-multiple-ciphers'
import { identifier } from '../../shared/validation'

export type MessageBookmarkCommand =
  | { kind: 'bookmarks-read'; chatId: string; all?: true }
  | { kind: 'bookmark-set'; chatId: string; messageId: string; on: boolean; all?: true }

// "나에게만 고정" (iOS MessageStore.isBookmarked with bookmarkOrder_{chat}): kept on this
// device only, in the order the messages were pinned. `all` (#906): one pinned for everyone in a room where that is not told
// to the other side; `scope` holds both ways a message can be pinned here (1: for me, 2: for everyone).
export function executeMessageBookmark(db: Database.Database, command: MessageBookmarkCommand): unknown {
  const chatId = identifier(command.chatId)
  if (command.kind === 'bookmarks-read') {
    const rows = db.prepare('SELECT message_id FROM message_bookmarks WHERE chat_id=? AND scope & ? ORDER BY created_at, message_id').all(chatId, command.all ? 2 : 1) as { message_id: string }[]
    return rows.map(row => identifier(row.message_id))
  }
  const messageId = identifier(command.messageId), bit = command.all ? 2 : 1
  if (command.on) db.prepare('INSERT INTO message_bookmarks(chat_id,message_id,created_at,scope) VALUES(?,?,?,?) ON CONFLICT(chat_id,message_id) DO UPDATE SET scope=scope|excluded.scope').run(chatId, messageId, Date.now(), bit)
  else {
    db.prepare('UPDATE message_bookmarks SET scope=scope&~? WHERE chat_id=? AND message_id=?').run(bit, chatId, messageId)
    db.prepare('DELETE FROM message_bookmarks WHERE chat_id=? AND message_id=? AND scope=0').run(chatId, messageId)
  }
  return null
}
