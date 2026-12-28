import { MorseCallableFailure } from '../network/morse-callable'
import type { WiderBlockCommand } from '../storage/wider-block-table'

// #1003 (contracts/1003-block-other-accounts.md §5-2): «다른 계정까지 차단». The person is blocked as always first; then the server is asked to
// widen it (widenMorseBlock). It answers the same whether it found another account or none, and this app tells nothing of it. A request that did
// not get through is kept on the device and goes again until the server takes it, or until the block is gone.
const longestRetryMs = 5 * 60_000, firstLookMs = 8000
// An answer this app does not know, however often: kept, and asked again the next time the app starts. No line is no answer.
const refusalLimit = 8
export interface WiderBlocksPort {
  store<T>(command: WiderBlockCommand): Promise<T>
  // Throws while there is no line or the screen is locked.
  widen(peerUid: string): Promise<Record<string, unknown>>
  // The day's count is full, and whoever pressed is not waiting for the answer any more: told once in the window, and that is the end of it.
  limitedLate(): void
}
type Outcome = 'done' | 'limited' | 'later'
const answered = (error: unknown): boolean => error instanceof MorseCallableFailure && error.delivery === 'answered'
// The block is written before the request goes, so NOT_BLOCKED is a block taken back since, here or on another device.
const over = (error: unknown): boolean => error instanceof MorseCallableFailure && error.delivery === 'answered' && (error.reason === 'NOT_BLOCKED' || error.status === 'INVALID_ARGUMENT')
// The switch was turned off meanwhile (§5-9): kept, and asked again the next time the app starts, not before.
const off = (error: unknown): boolean => error instanceof MorseCallableFailure && error.delivery === 'answered' && error.reason === 'WIDER_BLOCK_OFF'

export class WiderBlocks {
  private readonly waiting = new Map<string, { tries: number; resting?: true; listed?: true; refused?: number; timer?: ReturnType<typeof setTimeout> }>()
  private readonly sending = new Set<string>()
  private closed = false
  constructor(private readonly port: WiderBlocksPort, private readonly lookMs = firstLookMs) {}
  // What was left from the last run.
  async load(): Promise<void> {
    for (const uid of await this.port.store<string[]>({ kind: 'wider-blocks-read' })) if (!this.waiting.has(uid)) { this.waiting.set(uid, { tries: 0 }); void this.send(uid) }
  }
  // The person was blocked just now. True when the server said, while it was being waited for, that no more can be widened today.
  async add(uid: string): Promise<{ limited: boolean }> {
    clearTimeout(this.waiting.get(uid)?.timer)
    this.waiting.set(uid, { tries: 0 })
    await this.port.store({ kind: 'wider-block-save', uid, waiting: true }).catch(() => {})
    let looking = true, look: ReturnType<typeof setTimeout> | undefined
    const enough = new Promise<Outcome>(resolve => { look = setTimeout(() => { looking = false; resolve('later') }, this.lookMs) })
    try { return { limited: await Promise.race([this.send(uid, () => looking), enough]) === 'limited' } } finally { clearTimeout(look) }
  }
  // Unblocked, or blocked again as this account alone.
  forget(uid: string): void {
    const row = this.waiting.get(uid)
    if (row) { clearTimeout(row.timer); this.waiting.delete(uid) }
    if (!this.closed) void this.port.store({ kind: 'wider-block-save', uid, waiting: false }).catch(() => {})
  }
  // The account's list of blocked people came. One who was in it and is not now was unblocked on another device (§5-9): a later block of them is
  // another block, and asks for itself.
  listed(blocked: readonly string[]): void {
    if (!this.waiting.size) return
    const now = new Set(blocked)
    for (const [uid, row] of [...this.waiting]) if (now.has(uid)) row.listed = true; else if (row.listed) this.forget(uid)
  }
  // The line is back, or the screen was unlocked.
  retryNow(): void { for (const [uid, row] of this.waiting) if (!row.resting) { row.tries = 0; clearTimeout(row.timer); void this.send(uid) } }
  private async send(uid: string, looking: () => boolean = () => false): Promise<Outcome> {
    const row = this.waiting.get(uid)
    if (this.closed || !row || this.sending.has(uid)) return 'later'
    this.sending.add(uid)
    let outcome: Outcome = 'done', wait = 0
    try { if ((await this.port.widen(uid)).limited === true) outcome = 'limited' }
    catch (error) { if (off(error) || (answered(error) && !over(error) && (row.refused = (row.refused ?? 0) + 1) >= refusalLimit)) row.resting = true; else if (!over(error)) wait = Math.min(longestRetryMs, 2000 * 2 ** row.tries++) }
    this.sending.delete(uid)
    if (this.closed) return 'later'
    const now = this.waiting.get(uid)
    if (!now) return outcome
    // Taken back and asked for again while this one was out: the newer request goes by itself.
    if (now !== row) { void this.send(uid); return 'later' }
    if (row.resting) return 'later'
    if (!wait) { this.forget(uid); if (outcome === 'limited' && !looking()) this.port.limitedLate(); return outcome }
    clearTimeout(row.timer); row.timer = setTimeout(() => { void this.send(uid) }, wait)
    return 'later'
  }
  close(): void { this.closed = true; for (const row of this.waiting.values()) clearTimeout(row.timer); this.waiting.clear() }
}
