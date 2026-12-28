import { status } from '@grpc/grpc-js'
import { withFolderChange, type ChatFolder, type FolderChange } from '../../shared/chat-folders'
import { DocumentWriteFailure } from '../network/firestore-rpc'
import type { FolderChangeCommand, StoredFolderChange } from '../storage/folder-change-table'
import { postRetryDelay } from './channel-post-creation'

// #1079 (review 12-27 11:46): a chat folder made, changed, moved or deleted without a line was refused and went back on screen, where the phones
// keep it and send it later (the Firestore SDK's own queue). Each change is kept on this device, shows at once, and goes in the order it was done:
// now, or when the line is back. Every one of them may be sent twice without harm — a folder as it is to be, a deletion, an order — so one whose
// answer was lost simply goes again. What the server refuses is taken back.
export interface FolderChangesPort {
  store<T>(command: FolderChangeCommand): Promise<T>
  // The account is open and not locked. Without a line the write itself fails, and goes again.
  ready(): boolean
  write(change: FolderChange): Promise<void>
  changed(): void
  refused(change: FolderChange): void
}
// A change the server took stays over the list until the list shows it, and no longer than this: a later change from elsewhere is not hidden by it.
export const folderSettleMs = 10_000
const refusals = new Set<number>([status.PERMISSION_DENIED, status.NOT_FOUND, status.FAILED_PRECONDITION, status.INVALID_ARGUMENT])
const refusal = (error: unknown): boolean => error instanceof DocumentWriteFailure && refusals.has(error.code)
const looks = (folders: readonly ChatFolder[]): string => JSON.stringify(folders.map(folder => Object.entries(folder).sort(([a], [b]) => a < b ? -1 : 1)))

export class FolderChanges {
  private rows: (StoredFolderChange & { until?: number })[] = []
  private loading: Promise<void> | null = null
  private sending = false
  private attempt = 0
  private wake: ReturnType<typeof setTimeout> | null = null
  private readonly settling = new Set<ReturnType<typeof setTimeout>>()
  private closed = false
  constructor(private readonly port: FolderChangesPort, private readonly now = Date.now) {}

  // What was left from the last run comes first.
  load(): Promise<void> {
    return this.loading ??= this.port.store<StoredFolderChange[]>({ kind: 'folder-changes-read' }).then(rows => {
      if (this.closed || !rows.length) return
      this.rows = [...rows]; this.port.changed(); void this.go()
    }, error => { this.loading = null; throw error })
  }
  // Kept, and on its way: what the person sees no longer depends on the server.
  async add(change: FolderChange): Promise<void> {
    await this.load()
    const seq = await this.port.store<number>({ kind: 'folder-change-add', change })
    if (this.closed) return
    this.rows.push({ seq, change }); this.port.changed(); void this.go()
  }
  // The server's folders with what is not in them yet.
  over(folders: ChatFolder[]): ChatFolder[] {
    return this.rows.reduce((list, row) => row.until !== undefined && row.until <= this.now() ? list : withFolderChange(list, row.change), folders)
  }
  // The server's folders came: a change it took and now shows is over.
  seen(folders: ChatFolder[]): void {
    this.rows = this.rows.filter(row => row.until === undefined || (row.until > this.now() && looks(withFolderChange(folders, row.change)) !== looks(folders)))
  }
  // The line is back, or the screen was unlocked.
  retryNow(): void { this.attempt = 0; this.rest(); void this.go() }
  close(): void { this.closed = true; this.rest(); for (const timer of this.settling) clearTimeout(timer); this.settling.clear(); this.rows = [] }

  // The list may never show it, and then may say nothing more either (it was changed elsewhere since, or what it was about is gone): the server's list
  // is shown again without waiting for its next word.
  private settle(row: StoredFolderChange): void {
    const timer = setTimeout(() => {
      this.settling.delete(timer)
      if (!this.rows.includes(row)) return
      this.rows = this.rows.filter(other => other !== row); this.port.changed()
    }, folderSettleMs)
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
        void this.port.store({ kind: 'folder-change-over', seq: next.seq }).catch(() => {})
        if (refused) { this.rows = this.rows.filter(row => row !== next); this.port.changed(); this.port.refused(next.change) }
        else { next.until = this.now() + folderSettleMs; this.settle(next) }
      }
    } finally { this.sending = false }
  }
}
