import type Database from 'better-sqlite3-multiple-ciphers'
import { identifier } from '../../shared/validation'

export type ChatFlagCommand =
  | { kind: 'chat-flags-read' }
  | { kind: 'chat-flag-set'; chatId: string; muted?: boolean; mutedUntil?: number; archived?: boolean; category?: string | null; silent?: boolean }

// A chat's «알림 끄기» and «보관» kept on this device only, as Telegram keeps them per person. The iOS app
// writes chats.isMuted / isArchived into the room document everyone shares; the user chose not to follow that.
// silent: the chat's own «알림 소리 끄기» (gaps-3 #10), kept here so a restart, or a start without a line, keeps it (review
// 11-30 18:0x ③; tdesktop NotifySettings::update keeps it on the device at once, data_notify_settings.cpp:260-282).
// muted_until (#668): when a mute for a while ends, in seconds; 0 for one without an end. 0.241.61 does not read it.
export function executeChatFlag(db: Database.Database, command: ChatFlagCommand): unknown {
  if (command.kind === 'chat-flags-read') {
    const rows = db.prepare('SELECT chat_id, muted, muted_until, archived, category, silent FROM chat_flags').all() as { chat_id: string; muted: number; muted_until: number; archived: number; category: string | null; silent: number }[]
    return rows.flatMap(row => {
      try { return [{ chatId: identifier(row.chat_id), muted: row.muted === 1, mutedUntil: row.muted === 1 ? row.muted_until : 0, archived: row.archived === 1, category: row.category ? identifier(row.category) : null, silent: row.silent === 1 }] } catch { return [] }
    })
  }
  const chatId = identifier(command.chatId)
  if (command.muted === undefined && command.archived === undefined && command.category === undefined && command.silent === undefined) throw new Error('Invalid chat flag')
  if (command.category !== undefined && command.category !== null) identifier(command.category)
  if ((command.muted !== undefined && typeof command.muted !== 'boolean') || (command.archived !== undefined && typeof command.archived !== 'boolean') || (command.silent !== undefined && typeof command.silent !== 'boolean')) throw new Error('Invalid chat flag')
  if (command.mutedUntil !== undefined && (!command.muted || !Number.isSafeInteger(command.mutedUntil) || command.mutedUntil < 0)) throw new Error('Invalid chat flag')
  db.prepare('INSERT INTO chat_flags(chat_id,muted,archived) VALUES(?,0,0) ON CONFLICT(chat_id) DO NOTHING').run(chatId)
  if (command.muted !== undefined) db.prepare('UPDATE chat_flags SET muted=?, muted_until=? WHERE chat_id=?').run(command.muted ? 1 : 0, command.mutedUntil ?? 0, chatId)
  if (command.archived !== undefined) db.prepare('UPDATE chat_flags SET archived=? WHERE chat_id=?').run(command.archived ? 1 : 0, chatId)
  if (command.category !== undefined) db.prepare('UPDATE chat_flags SET category=? WHERE chat_id=?').run(command.category, chatId)
  if (command.silent !== undefined) db.prepare('UPDATE chat_flags SET silent=? WHERE chat_id=?').run(command.silent ? 1 : 0, chatId)
  db.prepare('DELETE FROM chat_flags WHERE chat_id=? AND muted=0 AND archived=0 AND category IS NULL AND silent=0').run(chatId)
  return null
}
