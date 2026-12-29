import type { ChatMessage } from '../../shared/model'
import { ReadFailure } from '../network/firestore-values'
import { retryDelay } from './entry-wait'

// Which options this account chose in a poll. The tally lives on the message, but a person's own answer
// does not: the server keeps it at messages/{id}/pollVotes/{uid} (morse-release-authority.js), and
// firestore.rules lets the voter `get` their own — even in an anonymous poll — while refusing `list`.
// So it is read one document at a time, for the polls on screen, and again whenever the message moves
// (anyone voting changes it, and this account may have voted from another device).
//
// Without this the card had nothing but the optimistic overlay to show: a vote appeared, and then
// vanished the moment somebody else answered and the overlay gave way to the server's copy. A poll that
// forbids changing a vote also looked open again, and the server refused the second try.
export class PollVotes {
  private readonly votes = new Map<string, { options: number[]; at: string }>()
  private readonly reading = new Set<string>()
  // #1192: a read that failed is tried again while its poll is on screen: until it lands the poll cannot be answered.
  private readonly retries = new Map<string, { tries: number; timer: ReturnType<typeof setTimeout> | null }>()
  private shown: readonly ChatMessage[] = []
  private closed = false
  constructor(private readonly read: (messageId: string) => Promise<number[] | null>, private readonly changed: () => void) {}

  // Null until this account's answer for that poll is known. Not read yet is not «not voted» (#1192): the card takes no
  // vote until the read lands (poll-results.ts pollTakesVote).
  mine(messageId: string): number[] | null { return this.votes.get(messageId)?.options ?? null }

  // The polls on screen. A read starts for one whose answer is unknown, or was read before the message
  // moved on; nothing is read twice at once.
  follow(messages: readonly ChatMessage[]): void {
    if (this.closed) return
    this.shown = messages
    const wanted = new Set<string>()
    for (const message of messages) {
      if (message.kind !== 'poll' || !message.poll || message.encrypted) continue
      wanted.add(message.id)
      const known = this.votes.get(message.id)
      if (known?.at === message.version || this.reading.has(message.id) || this.retries.get(message.id)?.timer) continue
      this.reading.add(message.id)
      const at = message.version
      void this.read(message.id).then(options => {
        this.reading.delete(message.id)
        if (this.closed) return
        const before = this.votes.get(message.id)
        this.retries.delete(message.id)
        this.votes.set(message.id, { options: options ?? [], at })
        if (this.votes.size > 200) this.votes.delete(this.votes.keys().next().value!)
        if (!before || before.at !== at || String(before.options) !== String(options ?? [])) this.changed()
      }, error => {
        this.reading.delete(message.id)
        if (this.closed) return
        // Refused, it is not to be known here: asking again says the same, and the server looks at the vote itself.
        if (error instanceof ReadFailure && error.code === 'permission') { if (!this.votes.has(message.id)) { this.votes.set(message.id, { options: [], at: '' }); this.changed() } return }
        const tries = (this.retries.get(message.id)?.tries ?? 0) + 1
        this.retries.set(message.id, { tries, timer: setTimeout(() => { this.retries.set(message.id, { tries, timer: null }); this.follow(this.shown) }, retryDelay(tries)) })
      })
    }
    // A poll that scrolled out of the window keeps its answer only while the window holds it.
    for (const id of [...this.votes.keys()]) if (!wanted.has(id)) this.votes.delete(id)
    for (const [id, retry] of [...this.retries]) if (!wanted.has(id)) { if (retry.timer) clearTimeout(retry.timer); this.retries.delete(id) }
  }
  close(): void { this.closed = true; for (const retry of this.retries.values()) if (retry.timer) clearTimeout(retry.timer)
    this.retries.clear(); this.shown = []; this.votes.clear(); this.reading.clear() }
}
