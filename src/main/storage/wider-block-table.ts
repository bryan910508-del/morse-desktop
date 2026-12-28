import type Database from 'better-sqlite3-multiple-ciphers'
import { identifier } from '../../shared/validation'

// #1003: people blocked with «다른 계정까지 차단» whose request the server has not taken yet (accounts/wider-blocks.ts).
export type WiderBlockCommand = { kind: 'wider-blocks-read' } | { kind: 'wider-block-save'; uid: string; waiting: boolean }
export const widerBlockTable = 'CREATE TABLE IF NOT EXISTS wider_blocks (uid TEXT PRIMARY KEY)'

export function executeWiderBlock(db: Database.Database, command: WiderBlockCommand): string[] | null {
  if (command.kind === 'wider-blocks-read') return (db.prepare('SELECT uid FROM wider_blocks').all() as { uid: string }[]).map(row => row.uid)
  if (command.waiting === true) db.prepare('INSERT OR IGNORE INTO wider_blocks(uid) VALUES(?)').run(identifier(command.uid))
  else db.prepare('DELETE FROM wider_blocks WHERE uid = ?').run(identifier(command.uid))
  return null
}
