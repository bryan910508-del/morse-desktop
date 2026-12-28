import type Database from 'better-sqlite3-multiple-ciphers'
import { chatFolderInput, chatFolderOrder, type FolderChange } from '../../shared/chat-folders'
import { identifier } from '../../shared/validation'

// #1079: what was changed in the chat folders and the server has not taken yet (accounts/folder-changes.ts), in the order it was done.
export type FolderChangeCommand = { kind: 'folder-changes-read' } | { kind: 'folder-change-add'; change: FolderChange } | { kind: 'folder-change-over'; seq: number }
export interface StoredFolderChange { seq: number; change: FolderChange }
export const folderChangeTable = 'CREATE TABLE IF NOT EXISTS folder_changes (seq INTEGER PRIMARY KEY AUTOINCREMENT, change TEXT NOT NULL)'

function folderChange(raw: FolderChange): FolderChange {
  if (raw.kind === 'save' && typeof raw.create === 'boolean') return { kind: 'save', folder: chatFolderInput(raw.folder), create: raw.create }
  if (raw.kind === 'delete') return { kind: 'delete', folderId: identifier(raw.folderId) }
  if (raw.kind === 'order') return { kind: 'order', folderIds: chatFolderOrder(raw.folderIds) }
  throw new Error('Invalid folder change')
}
export function executeFolderChange(db: Database.Database, command: FolderChangeCommand): StoredFolderChange[] | number | null {
  if (command.kind === 'folder-changes-read') {
    // One that cannot be read is no change any more: it does not hold back the ones after it.
    return (db.prepare('SELECT seq, change FROM folder_changes ORDER BY seq').all() as { seq: number; change: string }[])
      .flatMap(row => { try { return [{ seq: row.seq, change: folderChange(JSON.parse(row.change) as FolderChange) }] } catch { return [] } })
  }
  if (command.kind === 'folder-change-add') return Number(db.prepare('INSERT INTO folder_changes(change) VALUES(?)').run(JSON.stringify(folderChange(command.change))).lastInsertRowid)
  db.prepare('DELETE FROM folder_changes WHERE seq = ?').run(command.seq)
  return null
}
