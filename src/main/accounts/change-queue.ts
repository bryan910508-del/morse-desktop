import { status } from '@grpc/grpc-js'
import { DocumentWriteFailure } from '../network/firestore-rpc'
import { postRetryDelay } from './channel-post-creation'

// What the person changed in a list of their own (chat folders: folder-changes.ts; notes: note-changes.ts) is kept on this device, shows at once, and goes
// in the order it was done: now, or when the line is back, as the phones' Firestore SDK sends it. Every change may be sent twice without harm, so one
// whose answer was lost simply goes again. What the server refuses is taken back.
export interface StoredChange<Change> { seq: number; change: Change }
export interface ChangeQueuePort<Change, State> {
  read(): Promise<StoredChange<Change>[]>
  keep(change: Change): Promise<number>
  over(seq: number, refused: boolean): Promise<unknown>
  // The account is open and not locked. Without a line the write itself fails, and goes again.
  ready(): boolean
  write(change: Change): Promise<void>
  changed(): void
  refused(change: Change): void
  // The list with a change in it, and what of a list is compared to tell whether the server's shows it.
  apply(state: State, change: Change): State
  looks(state: State): string
}
// A change the server took stays over the list until the list shows it, and no longer than this: a later change from elsewhere is not hidden by it.
export const changeSettleMs = 10_000
const refusals = new Set<number>([status.PERMISSION_DENIED, status.NOT_FOUND, status.FAILED_PRECONDITION, status.INVALID_ARGUMENT])
const refusal = (error: unknown): boolean => error instanceof DocumentWriteFailure && refusals.has(error.code)

export class ChangeQueue<Change, State> {
  private rows: (StoredChange<Change> & { until?: number })[] = []
  private loading: Promise<void> | null = null
  private sending = false
  private attempt = 0
  private wake: ReturnType<typeof setTimeout> | null = null
  private readonly settling = new Set<ReturnType<typeof setTimeout>>()
  private closed = false
  constructor(private readonly port: ChangeQueuePort<Change, State>, private readonly now = Date.now) {}

  // What was left from the last run comes first.
  load(): Promise<void> {
    return this.loading ??= this.port.read().then(rows => {
      if (this.closed || !rows.length) return
      this.rows = [...rows]; this.port.changed(); void this.go()
    }, error => { this.loading = null; throw error })
  }
  // Kept, and on its way: what the person sees no longer depends on the server.
  async add(change: Change): Promise<void> {
    await this.load()
    const seq = await this.port.keep(change)
    if (this.closed) return
    this.rows.push({ seq, change }); this.port.changed(); void this.go()
  }
  // The server's list with what is not in it yet.
  over(state: State): State {
    return this.rows.reduce((list, row) => row.until !== undefined && row.until <= this.now() ? list : this.port.apply(list, row.change), state)
  }
  // The server's list came: a change it took and now shows is over.
  seen(state: State): void {
    this.rows = this.rows.filter(row => row.until === undefined || (row.until > this.now() && this.port.looks(this.port.apply(state, row.change)) !== this.port.looks(state)))
  }
  protected waiting(): Change[] { return this.rows.map(row => row.change) }
  // The line is back, or the screen was unlocked.
  retryNow(): void { this.attempt = 0; this.rest(); void this.go() }
  close(): void { this.closed = true; this.rest(); for (const timer of this.settling) clearTimeout(timer); this.settling.clear(); this.rows = [] }

  // The list may never show it, and then may say nothing more either (it was changed elsewhere since, or what it was about is gone): the server's list
  // is shown again without waiting for its next word.
  private settle(row: StoredChange<Change>): void {
    const timer = setTimeout(() => {
      this.settling.delete(timer)
      if (!this.rows.includes(row)) return
      this.rows = this.rows.filter(other => other !== row); this.port.changed()
    }, changeSettleMs)
    timer.unref?.(); this.settling.add(timer)
  }
  private rest(): void { if (this.wake) clearTimeout(this.wake); this.wake = null }
  private async go(): Promise<void> {
    if (this.sending) return
    this.sending = true
    try {
      for (;;) {
        const next = this.rows.find(row => row.until === undefined)
        if (this.closed || !next || !this.port.ready()) return
        let refused = false
        try { await this.port.write(next.change) }
        catch (error) {
          if (this.closed) return
          if (!refusal(error)) { this.rest(); this.wake = setTimeout(() => { this.wake = null; void this.go() }, postRetryDelay(++this.attempt)); return }
          refused = true
        }
        if (this.closed) return
        this.attempt = 0
        // Left behind by a store that failed, it goes once more the next time the app starts.
        void this.port.over(next.seq, refused).catch(() => {})
        if (refused) { this.rows = this.rows.filter(row => row !== next); this.port.changed(); this.port.refused(next.change) }
        else { next.until = this.now() + changeSettleMs; this.settle(next) }
      }
    } finally { this.sending = false }
  }
}
