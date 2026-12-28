import type Database from 'better-sqlite3-multiple-ciphers'
import { identifier } from '../../shared/validation'
import type { DialogPreferenceChange } from '../network/dialog-preference-write'

// #1147: what was chosen here for a chat — its archive, its mute, its sound — and has not reached the account yet, and when. The choice itself is in
// chat_flags; this says which of it is still to be told, so an app closed meanwhile tells it at the next start instead of taking the account's older answer.
// chosen_at: the server's time in ms (server-clock.ts), against the time the account's document was written.
// before (#1161): what the account had of each of them when it was chosen — archived 0 or 1, the mute's end in seconds (0 none), silent 0 or 1. Written with the
// name («archived:0»); a row an earlier version wrote has the names alone.
export type ChoiceBefore = Partial<Record<DialogPreferenceChange, number>>
export interface DialogChoice { chatId: string; changed: DialogPreferenceChange[]; chosenAt: number; before?: ChoiceBefore }
export type DialogChoiceCommand = { kind: 'dialog-choices-read' } | ({ kind: 'dialog-choice-put' } & DialogChoice) | { kind: 'dialog-choice-drop'; chatId: string }
export const dialogChoiceTable = 'CREATE TABLE IF NOT EXISTS dialog_choices (chat_id TEXT PRIMARY KEY, changed TEXT NOT NULL, chosen_at INTEGER NOT NULL)'
const names: readonly DialogPreferenceChange[] = ['archived', 'muted', 'sound']

export function executeDialogChoice(db: Database.Database, command: DialogChoiceCommand): DialogChoice[] | null {
  if (command.kind === 'dialog-choices-read') return (db.prepare('SELECT chat_id, changed, chosen_at FROM dialog_choices').all() as { chat_id: string; changed: string; chosen_at: number }[]).flatMap(row => {
    const written = new Map(row.changed.split(',').map(part => { const [name, was] = part.split(':'); return [name!, was ?? ''] as const })), changed = names.filter(name => written.has(name))
    const before = Object.fromEntries(changed.flatMap(name => /^\d{1,10}$/.test(written.get(name) ?? '') ? [[name, Number(written.get(name))]] : [])) as ChoiceBefore
    try { return changed.length ? [{ chatId: identifier(row.chat_id), changed, chosenAt: row.chosen_at, before }] : [] } catch { return [] }
  })
  const chatId = identifier(command.chatId)
  if (command.kind === 'dialog-choice-drop') { db.prepare('DELETE FROM dialog_choices WHERE chat_id=?').run(chatId); return null }
  const changed = names.filter(name => command.changed.includes(name))
  if (!changed.length || !Number.isSafeInteger(command.chosenAt) || command.chosenAt < 0) throw new Error('Invalid dialog choice')
  db.prepare('INSERT INTO dialog_choices(chat_id,changed,chosen_at) VALUES(?,?,?) ON CONFLICT(chat_id) DO UPDATE SET changed=excluded.changed, chosen_at=excluded.chosen_at').run(chatId, changed.map(name => { const was = command.before?.[name]; return Number.isSafeInteger(was) && was! >= 0 ? `${name}:${was}` : name }).join(','), command.chosenAt)
  return null
}
