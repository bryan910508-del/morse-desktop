// Backlog #418 (review 12-20 07:5x): true when the request on the socket settled (answered or not) before its line fell silent
// (socket-transport.ts quiet); false when the line has said nothing since, and the request goes on by the callable as well.
export async function answeredFirst(asked: Promise<unknown>, quiet: ((signal: AbortSignal) => Promise<void>) | undefined, signal: AbortSignal): Promise<boolean> {
  const settled = asked.then(() => true, () => true)
  if (!quiet) return settled
  const over = new AbortController()
  try { return await Promise.race([settled, quiet(AbortSignal.any([signal, over.signal])).then(() => false)]) } finally { over.abort() }
}
