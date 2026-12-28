// P2 gaps-64 = gaps-50 C1 (window_session_controller.cpp:2870-2891 · :2934-2938): the calendar opened from the search bar starts
// on the day of the topmost message on screen. The open history provides how to read it; the search bar asks when pressed.
const sources = new Map<string, () => number | null>()
const key = (accountUid: string, chatId: string): string => `${accountUid}\n${chatId}`

export function provideTopDate(accountUid: string, chatId: string, read: () => number | null): () => void {
  const at = key(accountUid, chatId)
  sources.set(at, read)
  return () => { if (sources.get(at) === read) sources.delete(at) }
}
export function topDate(accountUid: string, chatId: string): number | null {
  try { return sources.get(key(accountUid, chatId))?.() ?? null } catch { return null }
}
