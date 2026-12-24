// #100: a pin for everyone that this account may not unpin is hidden on this device only, by its bar's ✕ (TI
// ChatControllerLoadDisplayNode.swift:3496-3538); a new pin shows again, as the ids hidden are this chat's own.
const hiddenKey = (accountUid: string, chatId: string): string => `morse.pinsHiddenHere.${accountUid}.${chatId}`
export function pinsHiddenHere(accountUid: string, chatId: string): Set<string> {
  try { const raw: unknown = JSON.parse(localStorage.getItem(hiddenKey(accountUid, chatId)) ?? '[]'); return new Set(Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string').slice(-50) : []) } catch { return new Set() }
}
export function hidePinHere(accountUid: string, chatId: string, id: string): void {
  try { localStorage.setItem(hiddenKey(accountUid, chatId), JSON.stringify([...pinsHiddenHere(accountUid, chatId), id].slice(-50))) } catch { /* hidden while this window lives */ }
}
// Review 11-30 18:0x ③: the account left this Desktop for good (account-window-values.ts) — its hidden pins go with it, as
// tdesktop's go with Main::SessionSettings (_hiddenPinnedMessages, main_session_settings.cpp:66-67).
export function forgetPinsHiddenHere(accountUid: string): void {
  try {
    const prefix = `morse.pinsHiddenHere.${accountUid}.`, keys: string[] = []
    for (let index = 0; index < localStorage.length; index++) { const key = localStorage.key(index); if (key?.startsWith(prefix)) keys.push(key) }
    for (const key of keys) localStorage.removeItem(key)
  } catch { /* storage unavailable: nothing kept to forget */ }
}
