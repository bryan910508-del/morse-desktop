import type Database from 'better-sqlite3-multiple-ciphers'

// When each send of the last minute began (#442 D3): the server counts an account's messages over a minute whether or not the app was restarted in it.
const kept = 60000
export const sentTimesTable = 'CREATE TABLE IF NOT EXISTS sent_times (intent_id TEXT PRIMARY KEY, at REAL NOT NULL);'
export function markSent(db: Database.Database, id: string, now: number): void {
  db.prepare('DELETE FROM sent_times WHERE at<=? OR at>?').run(now - kept, now)
  db.prepare('INSERT OR REPLACE INTO sent_times(intent_id,at) VALUES(?,?)').run(id, now)
}
export const forgetSent = (db: Database.Database, id: string): void => { db.prepare('DELETE FROM sent_times WHERE intent_id=?').run(id) }
export const sentTimes = (db: Database.Database, now: number): number[] => (db.prepare('SELECT at FROM sent_times WHERE at>? AND at<=? ORDER BY at').all(now - kept, now) as { at: number }[]).map(row => row.at)
