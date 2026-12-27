// The words written for a story that is no longer the one shown — the person went on, or closed the viewer — and were not sent. They wait, until the app is
// closed, for that story to be shown to that account again.
const unsent = new Map<string, string>()
const keyOf = (accountUid: string, storyId: string): string => `${accountUid}/${storyId}`
export function keepUnsentReply(accountUid: string, storyId: string, words: string): void {
  const key = keyOf(accountUid, storyId), before = unsent.get(key)
  unsent.set(key, before ? `${before}\n${words}` : words)
}
export function takeUnsentReply(accountUid: string, storyId: string): string {
  const key = keyOf(accountUid, storyId), words = unsent.get(key) ?? ''
  unsent.delete(key)
  return words
}
export function forgetUnsentReplies(accountUid: string): void {
  for (const key of [...unsent.keys()]) if (key.startsWith(`${accountUid}/`)) unsent.delete(key)
}
