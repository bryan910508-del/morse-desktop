// Editors save continuously (Telegram local drafts). On quit, main asks the
// renderer to flush the last keystrokes before the account worker closes.
export const draftFlushers = new Set<() => Promise<void>>()
// What holds a field's words outside it — the send box, whose caption they are — gives them back first, so they are written with the rest; words that
// could not be given back stop the quit, as a draft that could not be written does.
export const heldWords = new Set<() => Promise<void> | void>()
// «쓰다 만 글 모두 지우기» (#1146): a field on screen whose words are kept elsewhere than a chat's draft empties with them.
export const clearedFields = new Set<() => void>()
const writes = new Set<Promise<unknown>>()

export function trackWrite<T>(promise: Promise<T>): Promise<T> {
  const settled = promise.then(() => undefined, () => undefined)
  writes.add(settled)
  void settled.finally(() => writes.delete(settled))
  return promise
}

export async function flushDrafts(): Promise<void> {
  await Promise.all([...heldWords].map(giveBack => giveBack()))
  await Promise.all([...draftFlushers].map(flush => flush()))
  await Promise.all([...writes])
}
