// The place a story reply is prepared in holds one at a time for an account: the replies go one after another, in the order they were sent, whatever came of the one before.
const lines = new Map<string, Promise<void>>()
export function inReplyLine<T>(accountUid: string, send: () => Promise<T>): Promise<T> {
  const turn = (lines.get(accountUid) ?? Promise.resolve()).then(send), over = turn.then(() => {}, () => {})
  lines.set(accountUid, over)
  void over.then(() => { if (lines.get(accountUid) === over) lines.delete(accountUid) })
  return turn
}
