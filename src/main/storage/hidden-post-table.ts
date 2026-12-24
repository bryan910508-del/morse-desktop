import type Database from 'better-sqlite3-multiple-ciphers'
import { identifier } from '../../shared/validation'

// #451: the account's hidden channel posts as this device last read them, for a first list drawn before (or without) the server's answer.
export interface HiddenPostRow { channelId: string; postId: string; at: number }
export type HiddenPostCommand = { kind: 'hidden-posts-read' } | { kind: 'hidden-posts-save'; rows: HiddenPostRow[] }

export function executeHiddenPost(db: Database.Database, command: HiddenPostCommand): unknown {
  if (command.kind === 'hidden-posts-read') {
    const rows = db.prepare('SELECT channel_id,post_id,hidden_at FROM hidden_posts').all() as { channel_id: string; post_id: string; hidden_at: number }[]
    return rows.flatMap(row => { try { return [{ channelId: identifier(row.channel_id), postId: identifier(row.post_id), at: row.hidden_at }] } catch { return [] } })
  }
  const insert = db.prepare('INSERT OR REPLACE INTO hidden_posts(channel_id,post_id,hidden_at) VALUES(?,?,?)')
  db.transaction(() => { db.exec('DELETE FROM hidden_posts'); for (const row of command.rows) insert.run(identifier(row.channelId), identifier(row.postId), row.at) })()
  return null
}
