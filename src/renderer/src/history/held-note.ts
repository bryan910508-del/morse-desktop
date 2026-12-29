import { useSyncExternalStore } from 'react'
import type { NoteFields } from '../../../shared/note-message'

// #1172 (contracts/1172-note-to-chat.md §1): the note a person chose to share stands over the chosen chat's field until they send it or take it away.
// `words` is the note as anybody reads it: the message's own text. In this window only; the note itself stays where it is.
export interface HeldNote { words: string; note: NoteFields }
const held = new Map<string, HeldNote>(), watchers = new Set<() => void>()
const key = (accountUid: string, chatId: string): string => `${accountUid}/${chatId}`
export const heldNote = (accountUid: string, chatId: string): HeldNote | null => held.get(key(accountUid, chatId)) ?? null
export function holdNote(accountUid: string, chatId: string, note: HeldNote | null): void {
  if (note) held.set(key(accountUid, chatId), note); else if (!held.delete(key(accountUid, chatId))) return
  for (const tell of watchers) tell()
}
const watch = (tell: () => void): (() => void) => { watchers.add(tell); return () => { watchers.delete(tell) } }
export const useHeldNote = (accountUid: string, chatId: string): HeldNote | null => useSyncExternalStore(watch, () => heldNote(accountUid, chatId))
