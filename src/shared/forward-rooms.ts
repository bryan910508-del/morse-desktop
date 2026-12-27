import type { InquiryForwardOutcome } from './channel-inquiries'

// #837: several messages into several inquiry rooms, each message to every room at once, in the order they were picked. A room one did not reach takes none
// after it, so its messages stay in order when it is tried again; the others go on.
export async function forwardToRooms(messages: number, rooms: readonly string[], send: (index: number, rooms: string[]) => Promise<InquiryForwardOutcome>,
  words: (reason: unknown) => string): Promise<{ missed: string[]; why: string }> {
  let missed: string[] = [], why = ''
  for (let index = 0; index < messages; index++) {
    const open = rooms.filter(id => !missed.includes(id))
    if (!open.length) break
    try { const result = await send(index, open); missed = [...missed, ...result.failed]; why ||= result.message }
    catch (reason) { missed = [...rooms]; why ||= words(reason); break }
  }
  return { missed, why }
}
