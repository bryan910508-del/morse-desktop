// Backlog #119 (contracts/translate-target.md §2-2): the language chosen for a room, kept on this device per account in
// localStorage (room → [language, when]), 1,000 rooms at most; the app's language is the default and is not kept. Nothing
// goes to the server or another device (Telegram's three apps keep it on the device too).
import { useEffect, useSyncExternalStore } from 'react'
import { language } from '../../../shared/i18n'
import { appTranslateTarget, keepAvailableRooms, normalizeTranslateTarget, rememberRoomTarget, translateTarget, translateTargetMax, translateTargets, type TranslateLanguage } from '../../../shared/translate-target'

const storagePrefix = 'morse.translateTo.'
type Kept = Record<string, [string, number]>
const cache = new Map<string, Kept>(), listeners = new Set<() => void>()

function read(accountUid: string): Kept {
  const known = cache.get(accountUid)
  if (known) return known
  let kept: Kept = {}
  try {
    const raw = JSON.parse(localStorage.getItem(storagePrefix + accountUid) ?? '{}') as unknown
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [room, value] of Object.entries(raw).slice(0, translateTargetMax)) {
        const lang = Array.isArray(value) ? normalizeTranslateTarget(value[0]) : null
        if (lang && typeof value[1] === 'number' && room.length <= 400) kept[room] = [lang, value[1]]
      }
    }
  } catch { kept = {} }
  const offered = languages.get(accountUid)
  if (offered) {
    const next = keepAvailableRooms(kept, availableCodes(offered))
    if (next !== kept) { kept = next; try { localStorage.setItem(storagePrefix + accountUid, JSON.stringify(kept)) } catch { /* kept while this window lives */ } }
  }
  cache.set(accountUid, kept)
  return kept
}

// Review 11-29 23:4x (contract §2-3): the languages this account's route translates into, asked once a window
// (translation-languages). Until they come, the table stands; once they do, a room kept in one the route cannot translate
// goes back to the app's language and its kept value goes.
const languages = new Map<string, TranslateLanguage[]>(), asking = new Set<string>()
const availableCodes = (offered: readonly TranslateLanguage[]): string[] => [language(), ...offered.map(item => item.code)]
export function loadTranslateLanguages(accountUid: string): void {
  if (languages.has(accountUid) || asking.has(accountUid)) return
  asking.add(accountUid)
  void window.morse.translationLanguages(accountUid).then(list => {
    languages.set(accountUid, list); cache.delete(accountUid)
    for (const listener of listeners) listener()
  }, () => {}).finally(() => asking.delete(accountUid))
}
export function useTranslateLanguages(accountUid: string): TranslateLanguage[] | null {
  useEffect(() => { loadTranslateLanguages(accountUid) }, [accountUid])
  const get = (): TranslateLanguage[] | null => languages.get(accountUid) ?? null
  return useSyncExternalStore(subscribe, get, get)
}

export function savedRoomTarget(accountUid: string, room: string): string | null { return read(accountUid)[room]?.[0] ?? null }
// The language this room's messages go into now (translateTarget): the one chosen, else the app's (appTranslateTarget —
// Japanese only when this device's translation offers it, #105).
export function roomTarget(accountUid: string, room: string): string {
  const offered = languages.get(accountUid)
  return translateTarget(savedRoomTarget(accountUid, room), appTranslateTarget(language(), offered ? offered.map(item => item.code) : null), offered ? availableCodes(offered) : translateTargets)
}
export function setRoomTarget(accountUid: string, room: string, lang: string): void {
  const next = rememberRoomTarget(read(accountUid), room, normalizeTranslateTarget(lang) ?? language(), language(), Date.now())
  cache.set(accountUid, next)
  try { localStorage.setItem(storagePrefix + accountUid, JSON.stringify(next)) } catch { /* kept while this window lives */ }
  for (const listener of listeners) listener()
}
export function forgetRoomTargets(accountUid: string): void {
  cache.delete(accountUid); languages.delete(accountUid)
  try { localStorage.removeItem(storagePrefix + accountUid) } catch { /* nothing kept */ }
}
function subscribe(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener) } }
export function useRoomTarget(accountUid: string, room: string): string {
  useEffect(() => { loadTranslateLanguages(accountUid) }, [accountUid])
  const get = (): string => roomTarget(accountUid, room)
  return useSyncExternalStore(subscribe, get, get)
}
export function onRoomTargetChange(listener: () => void): () => void { return subscribe(listener) }
