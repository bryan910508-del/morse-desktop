import { timestamp, type FirestoreDocument } from '../network/firestore-values'
import { serverNow } from '../network/server-clock'

// Review 11-22 22:5x (reports/server/2026-11-22-message-flood-bulk.md §3): the server stops an account that sent more
// than 30 messages in a minute for five minutes — users/{uid}.suspendedUntil (index.js:1553-1594 @8dffa83c) — and its
// refusal names no end (talky morse-message-authority.js:277, :460-462 @c0c12d5). As Android's AccountSendSuspension
// (AccountSendSuspension.kt:46-60 @52a09b15, iOS RateLimitService.checkSuspended) the end is read from the account's own
// user document when a send is refused, and the queue waits for it (outbox.ts drain, MessagingController.kt:5629-5635).
export function suspendedUntilOf(doc: FirestoreDocument | null): number {
  const raw = doc?.fields.suspendedUntil?.timestampValue
  if (raw === undefined) return 0
  try { const at = timestamp(raw, ''); return at.seconds * 1000 + Math.floor(at.nanoseconds / 1e6) } catch { return 0 }
}

export class SendSuspension {
  private until = 0
  private reading: Promise<number> | null = null
  // read: the account's own user document (session.ts gives its reader's getDocument of users/{uid}).
  constructor(private readonly read: (signal: AbortSignal) => Promise<FirestoreDocument | null>, private readonly now: () => number = serverNow) {}
  get end(): number { return this.until }
  held(): boolean { return this.until > this.now() }
  // One read at a time for the account; a failed one keeps the last known end (iOS cachedSuspendedUntil).
  refresh(signal: AbortSignal): Promise<number> {
    this.reading ??= this.read(signal).then(doc => { this.until = suspendedUntilOf(doc); return this.until }, () => this.until)
      .finally(() => { this.reading = null })
    return this.reading
  }
  // How long the queue waits: to the end and a second more, or tgnet's 2 s when no end is known
  // (MessagingController.kt resumeAfterSuspension). Release security pass 12-01 P3: refused again with no end known, the
  // wait doubles up to a minute (2 s for ever was ≈30 tries a minute, the rate that suspends); an end, or six quiet
  // minutes since the last unknown wait, start it over.
  private unknownWaits = 0
  private unknownAt = -Infinity
  resumeDelay(): number {
    const now = this.now(), left = this.until - now
    if (left > 0) { this.unknownWaits = 0; return left + 1000 }
    if (now - this.unknownAt > 6 * 60_000) this.unknownWaits = 0
    this.unknownAt = now
    return Math.min(60_000, 2000 * 2 ** this.unknownWaits++)
  }
}
