import { historyReadable } from '../network/firestore-values'
import { randomUUID } from 'node:crypto'
import type { ReplyBinding, ReplyDraftSnapshot } from '../../shared/reply-draft'
import type { ReplyDraftCommand } from '../storage/reply-draft-table'
import type { FirestoreReader } from '../network/firestore-rpc'
import { documents, type ReadDialog } from '../network/firestore-values'
import { originalPreview, replyOriginal } from './reply-context'
import { watchMessages } from './held-messages'
import { tr } from '../../shared/i18n'

interface Owner {
  dialog: ReadDialog; reader: FirestoreReader; load: number; loaded: boolean; read: boolean
  selection: ReplyBinding | null; state: 'loading' | 'ready' | 'error'
  original: ReturnType<typeof replyOriginal>; stop(): void; unsure?: boolean; timer?: ReturnType<typeof setTimeout>
}
export class ReplyDraft {
  private owner: Owner | null = null
  private revision = 0
  constructor(private readonly signal: AbortSignal, private readonly store: <T>(command: ReplyDraftCommand) => Promise<T>,
    private readonly changed: (chatId: string, value: ReplyDraftSnapshot) => void,
    private readonly hidden: (chatId: string, messageId: string) => boolean = () => false,
    // #315: another message is answered now, or none — the account's copy of the draft follows it (session.ts).
    private readonly answers: (chatId: string) => void = () => {}) {}
  // B354: the message being answered was deleted for me (here or on another device) — the reply goes, as tdesktop's
  // HistoryWidget::itemRemoved cancels it (history_widget.cpp:8358-8366).
  hiddenChanged(): void {
    const owner = this.owner, selection = owner?.selection
    if (owner && selection && this.current(owner) && this.hidden(owner.dialog.summary.id, selection.messageId)) void this.cancel(owner.dialog.summary.id, selection.selectionId).catch(() => {})
  }
  // The listen of what is kept for me alone answered, or failed.
  heldSettled(): void {
    const owner = this.owner, selection = owner?.selection
    if (!owner?.unsure || !selection || !this.current(owner) || !owner.loaded) return
    owner.unsure = false
    if (owner.dialog.held?.known?.() === false) { owner.state = 'ready'; this.publish(owner) } else void this.cancel(owner.dialog.summary.id, selection.selectionId).catch(() => {})
  }
  private frame(owner: Owner): ReplyDraftSnapshot {
    const selection = owner.selection ? { ...owner.selection } : null
    const preview = owner.state === 'ready' ? originalPreview(owner.original, owner.dialog) : null
    const status = !owner.loaded ? owner.state === 'error' ? 'error' : 'loading' : !selection ? 'none' :
      owner.state !== 'ready' ? owner.state : preview?.state === 'ready' ? 'ready' : 'unavailable'
    return { revision: this.revision, selection, status, preview: selection ? preview : null }
  }
  snapshot(chatId: string): ReplyDraftSnapshot {
    return this.owner?.dialog.summary.id === chatId ? this.frame(this.owner) : { revision: this.revision, selection: null, status: 'loading', preview: null }
  }
  private current(owner: Owner): boolean { return this.owner === owner && !this.signal.aborted }
  private publish(owner: Owner): void { if (this.current(owner)) { this.revision++; this.changed(owner.dialog.summary.id, this.frame(owner)) } }
  private stopWatch(owner: Owner): void { owner.stop(); owner.stop = () => {}; clearTimeout(owner.timer); owner.original = null; owner.unsure = false }
  clear(): void {
    const old = this.owner; this.owner = null
    if (old) {
      this.stopWatch(old)
      this.changed(old.dialog.summary.id, { revision: ++this.revision, selection: null, status: 'loading', preview: null })
    }
  }
  bind(dialog: ReadDialog, reader: FirestoreReader): void {
    this.clear()
    if (!historyReadable(dialog) || dialog.summary.kind === 'secret' || this.signal.aborted) return
    const owner: Owner = { dialog, reader, load: 0, loaded: false, read: false, selection: null, state: 'loading', original: null, stop: () => {} }
    this.owner = owner; this.publish(owner); void this.reload(owner)
  }
  updateDialog(dialog: ReadDialog): void { if (this.owner?.dialog.summary.id === dialog.summary.id) { this.owner.dialog = dialog; this.publish(this.owner) } }
  private async reload(owner: Owner): Promise<void> {
    const load = ++owner.load
    this.stopWatch(owner); owner.loaded = false; owner.state = 'loading'; this.publish(owner)
    try {
      const selection = await this.store<ReplyBinding | null>({ kind: 'reply-draft', chatId: owner.dialog.summary.id })
      if (!this.current(owner) || load !== owner.load) return
      const other = owner.read && owner.selection?.messageId !== selection?.messageId
      owner.selection = selection; owner.loaded = owner.read = true
      if (selection) this.watch(owner, selection)
      this.publish(owner)
      if (other) this.answers(owner.dialog.summary.id)
    } catch { if (this.current(owner) && load === owner.load) { owner.state = 'error'; this.publish(owner) } }
  }
  private watch(owner: Owner, selection: ReplyBinding): void {
    const name = `${documents}/chats/${owner.dialog.summary.id}/messages/${selection.messageId}`
    const load = owner.load, current = (): boolean => this.current(owner) && owner.load === load && owner.selection === selection
    owner.stop = watchMessages(owner.reader, owner.dialog, [name], this.signal, {
      snapshot: rows => {
        if (!current()) return
        clearTimeout(owner.timer)
        try {
          if ([...rows.keys()].some(key => key !== name)) throw new Error('Reply scope mismatch')
          const doc = rows.get(name), original = doc ? replyOriginal(doc, owner.dialog) : null
          // Gone before the chat was opened, or never here (a draft of another device, #315): the reply goes the same way (tdesktop
          // HistoryWidget::processReply cancels one its message is not found for, history_widget.cpp:11196-11198 at be80088b6).
          // One kept for me alone is not among the room's: until the listen of those has answered, it is not gone.
          owner.unsure = !doc && owner.dialog.held?.known?.() === false
          const had = owner.original || (!doc && !owner.unsure) || this.hidden(owner.dialog.summary.id, selection.messageId)
          owner.original = original && !original.system && original.kind !== 'unsupported' ? original : null; owner.state = !had && owner.unsure ? 'loading' : 'ready'
          // B354: the original was deleted while being answered — the reply goes (HistoryWidget::itemRemoved).
          if (had && (!owner.original || this.hidden(owner.dialog.summary.id, selection.messageId))) { void this.cancel(owner.dialog.summary.id, selection.selectionId).catch(() => {}); return }
          const at = owner.original?.expiresAt
          if (at && at > Date.now()) {
            const expire = (): void => {
              if (!current()) return
              if (at > Date.now()) owner.timer = setTimeout(expire, Math.min(2147483647, Math.max(1, at - Date.now())))
              // P2 gaps-63 #337: the original's auto-delete time came — the reply goes, as a deleted one does (history_widget.cpp:8387-8393).
              else { owner.original = null; this.publish(owner); void this.cancel(owner.dialog.summary.id, selection.selectionId).catch(() => {}) }
            }
            expire()
          }
        } catch { owner.original = null; owner.state = 'error' }
        this.publish(owner)
      },
      // #1149: the line gone for a moment, the message being answered stays over the field; the next answer takes its place, or takes it away.
      reconnecting: () => {},
      state: (state, error) => {
        if (!current() || state === 'ready') return
        clearTimeout(owner.timer); owner.original = null; owner.state = state === 'error' || error ? 'error' : 'loading'; this.publish(owner)
      }
    }, 1, 2 * 1024 * 1024)
  }
  async select(chatId: string, messageId: string): Promise<void> {
    const owner = this.owner
    if (!owner || owner.dialog.summary.id !== chatId || !this.current(owner)) throw new Error(tr('대화를 다시 선택해 주세요.'))
    owner.load++; this.stopWatch(owner); owner.loaded = false; owner.state = 'loading'; this.publish(owner)
    try {
      await this.store({ kind: 'reply-select', chatId, selection: { selectionId: randomUUID(), messageId } })
      if (this.current(owner)) await this.reload(owner)
    } catch { if (this.current(owner)) { owner.state = 'error'; this.publish(owner) }; throw new Error(tr('답장 대상을 저장하지 못했습니다.')) }
  }
  async cancel(chatId: string, selectionId: string): Promise<void> {
    const owner = this.owner
    if (!owner || owner.dialog.summary.id !== chatId || !this.current(owner)) throw new Error(tr('대화를 다시 선택해 주세요.'))
    await this.store({ kind: 'reply-clear', chatId, selectionId })
    if (this.current(owner)) await this.reload(owner)
  }
  validate(chatId: string, binding: ReplyBinding): void {
    const frame = this.snapshot(chatId)
    if (frame.status !== 'ready' || frame.selection?.selectionId !== binding.selectionId || frame.selection.messageId !== binding.messageId) throw new Error(tr('답장할 메시지를 불러오는 중이에요. 잠시 후 보내거나 답장을 취소해 주세요.'))
  }
  refresh(chatId: string): Promise<void> { return this.owner?.dialog.summary.id === chatId ? this.reload(this.owner) : Promise.resolve() }
}
