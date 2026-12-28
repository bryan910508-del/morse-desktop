// P2 gaps-63 = gaps-61 3-2: «읽지 않음으로 표시» on the open chat closes it first, as tdesktop does (window_peer_menu.cpp:707-739 ·
// history_widget.cpp:4747-4753). Main refuses to mark the chat it holds open, so the mark waits until the history has sent
// its close (morse:close-history) — IPC answers in order — or, if the chat never closes, until the bound.
const waiters = new Map<string, Set<(closed: Promise<unknown>) => void>>()
const key = (accountUid: string, chatId: string): string => `${accountUid}\n${chatId}`

export function historyClosing(accountUid: string, chatId: string, closed: Promise<unknown>): void {
  const at = key(accountUid, chatId), list = waiters.get(at)
  if (!list) return
  waiters.delete(at)
  for (const resolve of list) resolve(closed)
}
export function afterHistoryClosed(accountUid: string, chatId: string, boundMs = 2000): Promise<void> {
  const at = key(accountUid, chatId)
  return new Promise<void>(resolve => {
    let done = false
    const finish = (closed: Promise<unknown>): void => {
      if (done) return
      done = true; clearTimeout(timer); waiters.get(at)?.delete(entry)
      void closed.then(() => resolve(), () => resolve())
    }
    const entry = (closed: Promise<unknown>): void => finish(closed)
    const timer = setTimeout(() => finish(Promise.resolve()), boundMs)
    const list = waiters.get(at) ?? new Set()
    list.add(entry); waiters.set(at, list)
  })
}
