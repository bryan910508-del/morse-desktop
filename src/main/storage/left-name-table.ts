import type Database from 'better-sqlite3-multiple-ciphers'
import { identifier } from '../../shared/validation'

// #704: the names of people who left a group, as their public profiles said them last; '' for a deleted account.
export interface LeftName { uid: string; name: string }
export type LeftNameCommand = { kind: 'left-names-read' } | { kind: 'left-name-save'; row: LeftName }
export const leftNameTable = 'CREATE TABLE IF NOT EXISTS left_names (uid TEXT PRIMARY KEY, name TEXT NOT NULL)'
const maxLeftNames = 2000

export function executeLeftName(db: Database.Database, command: LeftNameCommand): LeftName[] | null {
  if (command.kind === 'left-names-read') return db.prepare('SELECT uid,name FROM left_names').all() as LeftName[]
  db.prepare('INSERT OR REPLACE INTO left_names(uid,name) VALUES(?,?)').run(identifier(command.row.uid), command.row.name.slice(0, 512))
  db.prepare('DELETE FROM left_names WHERE rowid NOT IN (SELECT rowid FROM left_names ORDER BY rowid DESC LIMIT ?)').run(maxLeftNames)
  return null
}
