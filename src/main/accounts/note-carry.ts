import { postRetryDelay } from './channel-post-creation'

// #742: a note on its way — a new one, or an edit saved — goes on by itself, as a post and a comment do
// (channel-comment-creation.ts): what never left goes when the connection is back, and one whose answer was lost is looked
// for first and sent again only if it is not there. `go` makes one attempt and says whether the note is still on its way.
export class NoteCarry {
  private attempt = 0
  private wake: ReturnType<typeof setTimeout> | null = null
  constructor(private readonly go: () => Promise<boolean>) {}
  pause(): void { if (this.wake) clearTimeout(this.wake); this.wake = null }
  // The connection is back, the lock is open, or the record was just read.
  resume(): void { this.attempt = 0; this.kick() }
  // An attempt ended with the note still on its way.
  later(): void { this.pause(); this.wake = setTimeout(() => { this.wake = null; this.kick() }, postRetryDelay(++this.attempt)) }
  private kick(): void { this.pause(); void this.go().then(waiting => { if (waiting) this.later() }, () => {}) }
}
