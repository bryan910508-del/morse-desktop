import type Database from 'better-sqlite3-multiple-ciphers'
import { forgetSent } from './sent-times'

// Review 12-22 23:5x ③ (#551, «보내기 취소»): what a cancel does is decided here, in one step with the row as it is then —
// the worker runs one command at a time, so a claim is wholly before or wholly after it. A row claimed ('uncertain': its
// send is out or going out) is kept as 'revoking', for the revoke to go after a copy the server may hold; any other row
// still holding its message is dropped from this device, and its claim then finds nothing to send.
// #553: `unemitted` — the live drain claimed the row and found it cancelled before emitting it (only it can know); that
// claim is no send: the row is dropped, and the sent time its claim kept (#442) goes with it.
export function cancelIntent(db: Database.Database, id: string, unemitted = false): 'revoke' | 'discard' | 'none' {
  return db.transaction((): 'revoke' | 'discard' | 'none' => {
    const row = db.prepare('SELECT state,reason FROM intents WHERE id=? AND wire IS NOT NULL').get(id) as { state: string; reason: string } | undefined
    if (!row || row.state === 'revoking') return 'none'
    db.prepare('DELETE FROM upload_parts WHERE intent_id=?').run(id)
    const next = row.state === 'uncertain' && !(unemitted && row.reason === 'ack-pending') ? 'revoking' : 'discarded'
    db.prepare("UPDATE intents SET state=?,wire=NULL,upload=NULL,source=NULL,reason='' WHERE id=?").run(next, id)
    if (next === 'discarded') forgetSent(db, id)
    return next === 'revoking' ? 'revoke' : 'discard'
  })()
}
