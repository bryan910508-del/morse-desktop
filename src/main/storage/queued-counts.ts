import type Database from 'better-sqlite3-multiple-ciphers'

// The queue's two kinds, each with its own bound: what a person writes or picks one at a time, and a forward's copies.
const of = (db: Database.Database, kind: 'IS NULL' | 'IS NOT NULL'): number => (db.prepare(`SELECT COUNT(*) AS n FROM intents WHERE wire IS NOT NULL AND forward_operation_id ${kind}`).get() as { n: number }).n
export const writtenQueued = (db: Database.Database): number => of(db, 'IS NULL')
export const copiesQueued = (db: Database.Database): number => of(db, 'IS NOT NULL')
