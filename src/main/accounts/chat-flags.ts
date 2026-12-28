import type { DialogSummary } from '../../shared/model'
import type { ChatFlagCommand } from '../storage/chat-flag-table'
import { tr } from '../../shared/i18n'

// category: the forum topic this device shows for a group (MorseGroupCategorySelection, selectedCategoryId_*).
// silent: the chat's own «알림 소리 끄기» (gaps-3 #10, review 11-30 18:0x ③), kept here as the others are.
// mutedUntil (#668): when a mute for a while ends, in seconds; 0 for one without an end.
interface Flags { muted: boolean; mutedUntil: number; archived: boolean; category: string | null; silent: boolean }

// This device's «알림 끄기» / «보관» per chat, read once per session. A change made while that read is on its
// way is newer than what the read brings, so it is kept.
export class ChatFlags {
  private readonly flags = new Map<string, Flags>()
  private readonly touched = new Set<string>()
  private state: 'unread' | 'reading' | 'read' = 'unread'
  // #1147: what the device holds is known; until then nothing of it is told to the account.
  get known(): boolean { return this.state === 'read' }
  private closed = false

  private ending: (() => void) | null = null

  constructor(private readonly store: <T>(command: ChatFlagCommand) => Promise<T>, private readonly arrived: () => void, private readonly now = Date.now,
    private readonly timer: (run: () => void, ms: number) => () => void = (run, ms) => { const id = setTimeout(run, ms); id.unref(); return () => clearTimeout(id) }, private readonly read: () => void = () => {}) {}

  load(): void {
    if (this.closed || this.state !== 'unread') return
    this.state = 'reading'
    this.store<({ chatId: string } & Flags)[]>({ kind: 'chat-flags-read' }).then(rows => {
      if (this.closed) return
      if (!Array.isArray(rows)) throw new Error('Unreadable chat flags')
      for (const row of rows) if (!this.touched.has(row.chatId)) this.flags.set(row.chatId, { muted: row.muted, mutedUntil: row.mutedUntil ?? 0, archived: row.archived, category: row.category ?? null, silent: row.silent === true })
      this.touched.clear()
      this.state = 'read'
      this.end(); this.read()
      if (rows.length) this.arrived()
    }).catch(() => { if (!this.closed && this.state === 'reading') this.state = 'unread' })
  }
  // #668: a mute for a while ends here, by the time this device keeps, whatever became of the account's document: it may never have been
  // written (no line), and a secret chat has none (tdesktop NotifySettings keeps mute_until and unmutes by its own timer,
  // data_notify_settings.cpp:476-487 unmuteByFinished).
  private over(flags: Flags): boolean { return flags.muted && flags.mutedUntil > 0 && flags.mutedUntil * 1000 <= this.now() }
  private end(): void {
    this.ending?.(); this.ending = null
    if (this.closed) return
    for (const [chatId, flags] of [...this.flags]) if (this.over(flags)) void this.set(chatId, { muted: false }).catch(() => {})
    const soonest = Math.min(...[...this.flags.values()].filter(flags => flags.muted && flags.mutedUntil > 0 && !this.over(flags)).map(flags => flags.mutedUntil * 1000))
    if (Number.isFinite(soonest)) this.ending = this.timer(() => { this.ending = null; this.end() }, Math.min(2147483647, Math.max(1000, soonest - this.now() + 500)))
  }
  // The room's shared isMuted / isArchived never count here; only what this device chose.
  apply(summary: DialogSummary): void {
    const flags = this.closed ? undefined : this.flags.get(summary.id)
    summary.muted = flags ? flags.muted && !this.over(flags) : false
    summary.archived = flags?.archived ?? false
    if (flags?.silent) summary.soundOff = true; else delete summary.soundOff
    summary.forumSelected = summary.forum && flags?.category && summary.forum.categories.some(category => category.id === flags.category) ? flags.category : null
  }
  async set(chatId: string, patch: Partial<Flags>): Promise<void> {
    if (this.closed) throw new Error(tr('계정이 변경되었습니다.'))
    const before = this.flags.get(chatId)
    // A mute without an end takes away the end of the one before it.
    const next = { muted: patch.muted ?? before?.muted ?? false, mutedUntil: patch.muted === undefined ? before?.mutedUntil ?? 0 : patch.muted ? patch.mutedUntil ?? 0 : 0, archived: patch.archived ?? before?.archived ?? false, category: patch.category !== undefined ? patch.category : before?.category ?? null, silent: patch.silent ?? before?.silent ?? false }
    if (this.state === 'reading') this.touched.add(chatId)
    this.flags.set(chatId, next)
    this.arrived()
    if (next.mutedUntil && next.mutedUntil !== before?.mutedUntil) this.end()
    try { await this.store({ kind: 'chat-flag-set', chatId, ...patch }) }
    catch (error) {
      if (before) this.flags.set(chatId, before); else this.flags.delete(chatId)
      this.arrived()
      throw error
    }
  }
  // What this device currently holds for a chat (defaults when nothing was chosen).
  current(chatId: string): Flags {
    const flags = this.closed ? undefined : this.flags.get(chatId)
    return { muted: flags ? flags.muted && !this.over(flags) : false, mutedUntil: flags?.mutedUntil ?? 0, archived: flags?.archived ?? false, category: flags?.category ?? null, silent: flags?.silent ?? false }
  }
  close(): void { this.closed = true; this.ending?.(); this.ending = null; this.flags.clear() }
}
