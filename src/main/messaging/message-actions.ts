import { createHash } from 'node:crypto'
import type { ChatMessage } from '../../shared/model'
import type { MessageActionRequest, MessageActionsSnapshot } from '../../shared/message-actions'
import { messageContent } from '../../shared/message-content'
import { DeliveryCommandFailure } from '../storage/delivery-client'
import type { MessageActionCommand, MessageActionStore, StoredMessageAction } from '../storage/message-action-protocol'
import { boolField, decodeMessage, withOwnWords, historyReadable, documentVersion, documents, mapField, messageNote, stringField, unlessBeforeMyLine, ReadFailure, type FirestoreDocument, type ReadDialog } from '../network/firestore-values'
import type { FirestoreReader } from '../network/firestore-rpc'
import { FloodWaited, MessageMutationFailure, NotEmitted } from '../network/contracts'
import { editMessageText } from '../network/message-edit-api'
import { selectionDigest, setMessageReaction } from '../network/message-reaction-api'
import { setMessagePollVote } from '../network/attachment-api'
import { setNoteChecks } from '../network/note-checks-api'
import { checksStand, noteOf } from '../../shared/note-message'
import { heldMessage, readHeld, readHeldEdit, requestsOf } from '../accounts/held-messages'
import type { AccountAuthorization } from './outbox'
import { recordRetry } from '../platform/connection-diagnostics'
import { tr } from '../../shared/i18n'
import { forwardedCopy } from '../../shared/forward'

// #456: the digest the queue keeps of what the person saw. An edit, a delete or a reaction goes on over a newer document whose
// message is still that; an action an earlier build left has none and needs its own version, as before.
const contentDigest = (content: string): string => createHash('sha256').update(content).digest('hex')
// #906: words kept for this account alone change without the message's version, so an edit over them goes by what was seen only.
const unchanged = (action: Pick<StoredMessageAction, 'kind' | 'messageId' | 'version' | 'seen'>, doc: FirestoreDocument, message: ChatMessage | null, dialog?: ReadDialog): boolean =>
  (documentVersion(doc) === action.version && !(action.kind === 'edit' && dialog?.held?.edit?.(action.messageId))) || Boolean(message && action.seen !== undefined && contentDigest(messageContent(message)) === action.seen)
const changedReason = (): string => tr('메시지가 변경되었습니다. 최신 메시지에서 다시 선택해 주세요.')

interface Context { ready: boolean; reader: FirestoreReader | null; dialogs: Map<string, ReadDialog> }
export function canApplyAction(request: Pick<MessageActionRequest, 'kind'>, message: ChatMessage, dialog: ReadDialog): boolean {
  if (!message.version || message.encrypted || message.system || !message.serverConfirmed || (!historyReadable(dialog) || dialog.summary.kind === 'secret')) return false
  if (request.kind === 'edit') return message.kind === 'text' && message.senderId === dialog.accountUid && !message.note && !forwardedCopy(message)
  // A vote goes into a poll that is still open. Telegram lets anyone in the room vote, the sender too
  // (TelegramMediaPoll: only `isClosed` closes it), and the server draws the same line.
  if (request.kind === 'poll-vote') return message.kind === 'poll' && Boolean(message.poll) && !message.poll!.closed
  if (request.kind === 'note-checks') return Boolean(noteOf(message)?.lines.length)
  // Saved Messages holds one copy, on the server, so deleting a note there deletes it — firestore.rules
  // says so for this room by name («1:1/메모 채팅 멤버라면 모든 메시지 삭제 가능»:
  // `isOneOnOneChatParticipant(chatId)` is true of a room whose only participant is me). Refusing it
  // here left the window with nothing but a local hide, so a note a person had deleted was still on
  // their phone, and came back to this window on the next install.
  if (request.kind === 'delete') return true
  return true
}

// A reaction and a vote may be sent again under their own clientRevision: the server applies one revision once and
// answers the repeat with alreadyApplied (firebase/functions/morse-release-authority.js:296 for a reaction, :676 for a
// vote). So one the connection could not settle goes again after a growing wait of up to a minute, for as long as it
// is unsettled, instead of stopping on the account (user decision 2026-09-29; Telegram resends under the same
// random_id, iOS MorsePendingReactionSync doubles from a second). Only the server's own refusal ends it.
// An edit or a delete is a conditional write on the version just read, and is never sent again on its own — but for one
// more reading when the document moved between that reading and the write (#456), and but for one of which nothing left yet (#1126: the app's proof or the
// line was not there for a moment): that is no answer, and it is read and decided anew when it goes. One that goes as a command (#414) names its revision and the words it
// started from, so it goes again as a reaction does.
// The wait starts again from a second after each reconnection — pause() clears it — as MTProto resends what it holds
// as soon as the connection is back.
export function reactionRetryDelay(attempt: number): number { return Math.min(60000, 1000 * 2 ** (attempt - 1)) }
const resendable = (action: Pick<StoredMessageAction, 'kind'>): boolean => action.kind === 'reaction' || action.kind === 'poll-vote' || action.kind === 'note-checks'
// These do not need the message to have stood still: others vote and check lines meanwhile.
const overAny = (action: Pick<StoredMessageAction, 'kind'>): boolean => action.kind === 'poll-vote' || action.kind === 'note-checks'

export class MessageActions {
  private closed = false
  private failed = false
  private generation = new AbortController()
  private task: Promise<void> | null = null
  private writes = new Set<Promise<unknown>>()
  private rerun = false
  private checked = new Set<string>()
  // Read once more already, for a write the document moved under (#456).
  private reread = new Set<string>()
  private retries = new Map<string, { attempt: number; at: number }>()
  private waking: ReturnType<typeof setTimeout> | null = null
  private views = new Set<string>()
  // Whether the store still answers (outbox.ts storageUsable), and how many times in a row the queue stopped on it.
  usable: () => boolean = () => false
  private storeFailures = 0
  private busy: string | null = null
  private revision = 0

  constructor(private readonly uid: string, private readonly auth: AccountAuthorization, private readonly storage: MessageActionStore,
    private readonly context: () => Context, private readonly changed: (chatId: string, snapshot: MessageActionsSnapshot) => void,
    // #414: whether this account's edits go as one command; null while that could not be read. Written the old way an edit is read by somebody who blocked
    // this account (#906), so that is only for a switch that was read as off, or a server that says so.
    private readonly editCommand: () => Promise<boolean | null> = async () => false) {}
  private active(signal: AbortSignal): boolean {
    return !this.closed && !this.failed && !signal.aborted && !this.auth.signal.aborted && this.auth.sender.ready && this.context().ready
  }
  private async store<T = void>(command: MessageActionCommand): Promise<T> {
    if (this.closed || this.failed) throw new Error(tr('메시지 작업 저장소를 사용할 수 없습니다.'))
    const task = this.storage<T>(command); this.writes.add(task)
    try { return await task }
    catch (error) {
      // #587 (as OutboxPump.store): one failed command leaves the queue running (kick looks again); only a store that has given up stops it.
      if ((!(error instanceof DeliveryCommandFailure) || error.code === 'storage') && !this.usable()) { this.failed = true; this.pause() }
      throw error
    } finally { this.writes.delete(task) }
  }
  private frame(chatId: string, rows: StoredMessageAction[], revision: number): MessageActionsSnapshot {
    const dialog = this.context().dialogs.get(chatId)
    const visible = !this.closed && !this.auth.signal.aborted && this.context().ready && Boolean(dialog && historyReadable(dialog) && dialog.summary.kind !== 'secret')
    return { revision, ready: visible && this.active(this.generation.signal),
      message: this.failed ? tr('메시지 작업을 저장하지 못했습니다. 앱을 다시 열어 주세요.') : '',
      items: visible ? rows.filter(row => row.chatId === chatId).map(row => ({ id: row.id, messageId: row.messageId,
        kind: row.kind, preview: row.preview, state: row.state, reason: row.reason, busy: row.id === this.busy,
        ...(row.state === 'failed' && row.kind === 'edit' ? { words: row.text ?? '' } : {}) })) : [] }
  }
  async snapshot(chatId: string): Promise<MessageActionsSnapshot> {
    this.views.add(chatId)
    const revision = ++this.revision
    try { return this.frame(chatId, await this.store<StoredMessageAction[]>({ kind: 'action-list' }), revision) }
    catch { return this.frame(chatId, [], revision) }
  }
  forget(chatId: string): void { this.views.delete(chatId) }
  private async publish(): Promise<void> {
    if (this.closed || !this.views.size) return
    const revision = ++this.revision
    let rows: StoredMessageAction[] = []
    if (!this.failed) try { rows = await this.store<StoredMessageAction[]>({ kind: 'action-list' }) } catch { /* frame reports storage errors */ }
    if (!this.closed) for (const id of this.views) this.changed(id, this.frame(id, rows, revision))
  }
  async enqueue(chatId: string, request: MessageActionRequest, message: ChatMessage): Promise<void> {
    const dialog = this.context().dialogs.get(chatId)
    if (!this.active(this.generation.signal) || !dialog || !canApplyAction(request, message, dialog) || message.version !== request.version) throw new Error(tr('최신 메시지를 다시 선택해 주세요.'))
    try { await this.store({ kind: 'action-enqueue', action: { ...request, seen: contentDigest(request.seen ?? messageContent(message)), chatId, preview: message.text.slice(0, 160), state: 'queued', reason: '' } }) }
    catch (error) {
      if (error instanceof DeliveryCommandFailure && error.code !== 'storage') throw new Error(tr('이 메시지에 진행 중인 작업이 있거나 대기 목록이 가득 찼습니다. 먼저 결과를 확인해 주세요.'))
      throw error
    }
    void this.publish(); this.kick()
  }
  pause(): void {
    this.generation.abort(); this.generation = new AbortController(); this.checked.clear()
    this.retries.clear(); this.unschedule(); void this.publish()
  }
  private unschedule(): void { if (this.waking) { clearTimeout(this.waking); this.waking = null } }
  // Wake the drain when the earliest waiting reaction is due, so the loop never spins on a row it must not try yet.
  private schedule(rows: StoredMessageAction[], now: number): void {
    const due = rows.map(row => this.retries.get(row.id)?.at ?? 0).filter(at => at > now)
    if (!due.length) return
    this.unschedule()
    this.waking = setTimeout(() => { this.waking = null; this.kick() }, Math.max(50, Math.min(...due) - now))
  }
  resume(): void { void this.publish(); this.kick() }
  // The network is back (reachability.ts): a reaction or a vote waiting out its wait goes now, and its waits start over.
  retryNow(): void { this.retries.clear(); this.unschedule(); this.kick() }
  private kick(): void {
    if (!this.active(this.generation.signal)) return
    if (this.task) { this.rerun = true; return }
    const task = this.drain(this.generation.signal)
    this.task = task
    void task.then(() => { this.storeFailures = 0 }, () => {
      if (this.closed || this.failed || this.task !== task) return
      // What was marked as possibly sent is looked up again.
      this.checked.clear(); this.unschedule()
      this.waking = setTimeout(() => { this.waking = null; this.kick() }, reactionRetryDelay(++this.storeFailures))
    }).finally(() => {
      if (this.task !== task) return
      this.task = null; this.busy = null; void this.publish()
      if (this.rerun) { this.rerun = false; this.kick() }
    })
  }
  private async exact(action: StoredMessageAction, signal: AbortSignal, collection = 'messages'): Promise<FirestoreDocument | null> {
    const context = this.context(), reader = context.reader
    if (!reader || !this.active(signal) || !context.dialogs.get(action.chatId) || !historyReadable(context.dialogs.get(action.chatId)!)) throw new Error(tr('계정 연결이 변경되었습니다.'))
    const name = `${documents}/chats/${action.chatId}/${collection}/${action.messageId}`
    const asked = reader.query(`${documents}/chats/${action.chatId}`, { from: [{ collectionId: collection }],
      where: { fieldFilter: { field: { fieldPath: '__name__' }, op: 'EQUAL', value: { referenceValue: name } } }, limit: { value: 1 } }, signal)
    const rows = await (collection === 'messages' ? unlessBeforeMyLine(context.dialogs.get(action.chatId), asked, []) : asked)
    if (!this.active(signal) || !this.context().dialogs.get(action.chatId) || !historyReadable(this.context().dialogs.get(action.chatId)!)) throw new Error(tr('계정 연결이 변경되었습니다.'))
    if (rows.length > 1 || (rows[0] && rows[0].name !== name)) throw new Error(tr('지금은 할 수 없어요. 다시 시도해 주세요.'))
    return rows[0] ?? null
  }
  // The message where it is: among the room's own, or kept for this account alone (#906, held-messages.ts). `doc` is read as any message of the room is;
  // `held` is the one written to.
  private async target(action: StoredMessageAction, signal: AbortSignal): Promise<{ doc: FirestoreDocument; held: FirestoreDocument | null } | null> {
    const doc = await this.exact(action, signal); if (doc) return { doc, held: null }
    const held = await readHeld(this.context().reader!, this.uid, action.chatId, action.messageId, signal), named = held ? heldMessage(held, this.uid) : null
    if (!this.active(signal)) throw new Error(tr('계정 연결이 변경되었습니다.'))
    return held && named ? { doc: named.doc, held } : null
  }
  // This account's own vote, read one document at a time: firestore.rules allows the reader to `get`
  // their own pollVotes/{uid} and refuses `list` outright, so the query `exact` uses cannot be used here.
  private async voteReceipt(action: StoredMessageAction, signal: AbortSignal): Promise<FirestoreDocument | null> {
    const context = this.context(), reader = context.reader, dialog = context.dialogs.get(action.chatId)
    if (!reader || !this.active(signal) || !dialog || !historyReadable(dialog)) throw new Error(tr('계정 연결이 변경되었습니다.'))
    const path = `${documents}/chats/${action.chatId}/messages/${action.messageId}/pollVotes/${this.uid}`
    const doc = await reader.getDocument(path, signal, () => {
      const current = this.context().dialogs.get(action.chatId)
      if (!this.active(signal) || !current || !historyReadable(current)) throw new Error(tr('계정 연결이 변경되었습니다.'))
    })
    if (doc && doc.name !== path) throw new Error(tr('지금은 할 수 없어요. 다시 시도해 주세요.'))
    return doc
  }
  // The words kept for this account alone, as the server has them: asked for once while the listen that brings them is not current, and after the server said
  // they are others. They are on the screen from then on too, so an edit made over older ones is refused as any other is, and the next press goes.
  private async learnWords(action: StoredMessageAction, dialog: ReadDialog, signal: AbortSignal): Promise<void> {
    const held = dialog.held
    if (!held?.learn || dialog.summary.kind !== 'direct' || (held.known?.() !== false && !this.reread.has(action.id))) return
    const before = held.edit?.(action.messageId) ?? null, own = await readHeldEdit(this.context().reader!, this.uid, action.chatId, action.messageId, signal)
    if ((held.edit?.(action.messageId) ?? null) === before) held.learn(action.messageId, own)
  }
  // Whether the server took this very edit: the words are those, the message says so (editRequest: its last request and those before it), or what it
  // keeps of it for this account alone does (#906).
  private async edited(action: StoredMessageAction, doc: FirestoreDocument, signal: AbortSignal): Promise<boolean> {
    const read = withOwnWords(doc, this.context().dialogs.get(action.chatId)?.held).fields, request = mapField(doc.fields, 'editRequest')
    if (stringField(read, 'text', 100000) === action.text && boolField(read, 'isEdited')) return true
    if (requestsOf(request).includes(action.id)) return true
    return (await readHeldEdit(this.context().reader!, this.uid, action.chatId, action.messageId, signal))?.revisions.includes(action.id) === true
  }
  private async resolve(action: StoredMessageAction, signal: AbortSignal): Promise<'done' | 'same' | 'unknown'> {
    const doc = (await this.target(action, signal))?.doc
    if (!doc) { await this.store({ kind: 'action-finish', id: action.id }); return 'done' }
    if (action.kind === 'reaction') {
      const receipt = mapField(mapField(doc.fields, 'reactionRequestByUid'), this.uid)
      if (stringField(receipt, 'clientRevision', 160) === action.id && stringField(receipt, 'selectionDigest', 64) === selectionDigest(action.reactions!)) {
        await this.store({ kind: 'action-finish', id: action.id }); return 'done'
      }
      // A different device may have overwritten the last revision. There is no
      // permanent per-operation receipt proving this request cannot arrive later.
      return 'unknown'
    }
    if (action.kind === 'poll-vote') {
      // pollVotes/{uid} holds the selection and the revision that wrote it, and a vote taken back
      // leaves no document at all (morse-release-authority.js: the receipt is only set when something
      // was chosen). Either is proof; anything else may still arrive, as a reaction may.
      const vote = await this.voteReceipt(action, signal)
      if (vote ? stringField(vote.fields, 'clientRevision', 160) === action.id : !action.options!.length) {
        await this.store({ kind: 'action-finish', id: action.id }); return 'done'
      }
      return 'unknown'
    }
    if (action.kind === 'note-checks') {
      const note = messageNote(doc.fields).note
      if (note && !checksStand(note.checks, action.checks!)) return 'unknown'
      await this.store({ kind: 'action-finish', id: action.id }); return 'done'
    }
    const dialog = this.context().dialogs.get(action.chatId), message = dialog ? decodeMessage(doc, dialog) : null
    if (action.kind === 'edit' && documentVersion(doc) !== action.version && stringField(doc.fields, 'text', 100000) === action.text && boolField(doc.fields, 'isEdited')) {
      await this.store({ kind: 'action-finish', id: action.id }); return 'done'
    }
    if (action.kind === 'edit' && await this.edited(action, doc, signal)) { await this.store({ kind: 'action-finish', id: action.id }); return 'done' }
    if (!unchanged(action, doc, message, dialog)) {
      await this.store({ kind: 'action-state', id: action.id, state: 'failed', reason: changedReason() })
      return 'done'
    }
    return 'same'
  }
  private async drain(signal: AbortSignal): Promise<void> {
    await this.store({ kind: 'action-prune', allowed: [...this.context().dialogs.values()].filter(dialog => dialog.summary.kind !== 'secret').map(dialog => dialog.summary.id) })
    while (this.active(signal)) {
      const rows = await this.store<StoredMessageAction[]>({ kind: 'action-list' })
      if (!this.active(signal)) return
      // Retain the lookup guard for unresolved actions, not every completed ID.
      // This is the full pending list in the serialized drain, not a view snapshot.
      const uncertain = new Set(rows.filter(row => row.state === 'uncertain').map(row => row.id))
      for (const id of this.checked) if (!uncertain.has(id)) this.checked.delete(id)
      const now = Date.now()
      const action = rows.find(row => { const dialog = this.context().dialogs.get(row.chatId)
        return dialog && historyReadable(dialog) && (row.state === 'queued' || (row.state === 'uncertain' && !this.checked.has(row.id)))
          && (this.retries.get(row.id)?.at ?? 0) <= now })
      if (!action) { this.schedule(rows, now); return }
      this.busy = action.id; this.checked.add(action.id); void this.publish()
      if (!this.context().dialogs.has(action.chatId)) { await this.store({ kind: 'action-finish', id: action.id }); continue }
      if (action.state === 'uncertain') {
        // Left unsettled by an app that ended mid-send (or by an earlier version): read once. A reaction or a vote the
        // server does not show as applied goes back into the queue under its revision.
        try {
          if (await this.resolve(action, signal) !== 'done' && (resendable(action) || (action.kind === 'edit' && await this.editCommand())) && this.active(signal)) await this.store({ kind: 'action-state', id: action.id, state: 'queued', reason: '' })
        } catch (error) { recordRetry(action.kind, 'check', error) /* keep the durable uncertainty */ }
        continue
      }
      const command = action.kind === 'edit' && await this.editCommand() !== false
      if (!this.active(signal)) return
      let attempted = false, again = resendable(action) || command
      try {
        const found = await this.target(action, signal), doc = found?.doc, held = found?.held ?? null, dialog = this.context().dialogs.get(action.chatId)
        if (command && doc && dialog) await this.learnWords(action, dialog, signal)
        const message = doc && dialog ? decodeMessage(doc, dialog) : null
        if (!doc || !message) { await this.store({ kind: 'action-finish', id: action.id }); continue }
        // An edit sent before whose answer was lost, and the look for it too: it is there.
        if (action.kind === 'edit' && !unchanged(action, doc, message, dialog) && await this.edited(action, doc, signal)) {
          this.retries.delete(action.id); this.reread.delete(action.id); await this.store({ kind: 'action-finish', id: action.id }); continue
        }
        // A vote is the one action that does not need the message to have stood still: the tally lives on
        // the message, so anyone else voting moves its version, and an edit or a delete is a conditional
        // write where a vote is not — the server applies one clientRevision once
        // (morse-release-authority.js keeps it in pollVotes/{uid}). Requiring the version here killed a
        // vote with «메시지가 변경되었습니다» whenever someone else answered first, which in a busy poll
        // is most of the time.
        // The others need only that it still is what the person saw (#456); the write is made on the version read here.
        if (!dialog || (!overAny(action) && !unchanged(action, doc, message, dialog)) || !canApplyAction(action, message, dialog)) throw new MessageMutationFailure(changedReason(), true)
        if (action.kind === 'delete' && !held && await this.exact(action, signal, 'revokedForAll')) throw new MessageMutationFailure(tr('이미 삭제 기록이 있는 메시지입니다. 대화를 새로 불러와 주세요.'), true)
        if (!this.active(signal)) return
        if (command) {
          attempted = true
          if (await editMessageText(this.auth, this.uid, action, stringField(withOwnWords(doc, dialog.held).fields, 'text', 100000), signal)) {
            if (!this.active(signal)) return
            this.retries.delete(action.id); this.reread.delete(action.id)
            await this.store({ kind: 'action-finish', id: action.id }); continue
          }
          // There is no such command for this account after all: it is written as before.
          again = attempted = false
          if (!this.active(signal)) return
        }
        // An edit or a delete is marked as possibly sent before it goes, so one an ended app left mid-send is checked
        // rather than repeated. A reaction or a vote needs no such mark — whatever became of it, it goes again under
        // its revision — so it stays 'queued' and is never shown as unsettled before anything was sent.
        if (!resendable(action) && !await this.store<boolean>({ kind: 'action-claim', id: action.id })) continue
        if (!this.active(signal)) return
        const reader = this.context().reader!
        attempted = true
        if (action.kind === 'edit') await reader.editText(held ?? doc, action.text!, signal)
        else if (action.kind === 'delete' && held) await reader.deleteHeld(action.chatId, action.messageId, signal)
        else if (action.kind === 'delete') await reader.deleteMessage(doc, action.chatId, action.messageId, this.uid, signal)
        else if (action.kind === 'poll-vote') await setMessagePollVote(this.auth, this.uid, action.chatId, action.messageId, action.options!, action.id, signal)
        else if (action.kind === 'note-checks') await setNoteChecks(this.auth, this.uid, action.chatId, action.messageId, action.checks!, signal)
        else await setMessageReaction(this.auth, this.uid, action, signal)
        if (!this.active(signal)) return
        this.retries.delete(action.id); this.reread.delete(action.id)
        await this.store({ kind: 'action-finish', id: action.id })
      } catch (error) {
        // A reaction or a vote interrupted by the connection going is still 'queued' and goes when it is back.
        if (!this.active(signal)) return
        const unsent = attempted ? error instanceof NotEmitted : error instanceof ReadFailure && error.code === 'network'
        if (unsent || (again && !(error instanceof MessageMutationFailure && error.definitive))) {
          // NotEmitted: the request never left (morse-callable.ts 'not-sent'), so there is nothing to look for.
          await this.retried(action, attempted && !(error instanceof NotEmitted), signal, attempted ? 'send' : 'read', error); continue
        }
        recordRetry(action.kind, attempted ? 'send' : 'read', error)
        // #456: the document moved between the reading and the write. Nothing was written; it is read once more, and goes if it still is what was seen.
        if (error instanceof MessageMutationFailure && error.stale && !this.reread.has(action.id)) {
          this.reread.add(action.id); await this.store({ kind: 'action-state', id: action.id, state: 'queued', reason: '' }); continue
        }
        this.reread.delete(action.id)
        if (!attempted || error instanceof NotEmitted || (error instanceof MessageMutationFailure && error.definitive)) {
          await this.store({ kind: 'action-state', id: action.id, state: 'failed', reason: error instanceof MessageMutationFailure ? error.stale ? changedReason() : error.message : tr('요청을 보내지 못했습니다. 연결과 최신 메시지를 확인해 주세요.') })
        } else {
          await this.store({ kind: 'action-state', id: action.id, state: 'uncertain', reason: tr('결과를 확인하지 못했습니다. 기록을 확인해 주세요.') })
          try { await this.resolve(action, signal) } catch { /* canonical reads may also be unavailable */ }
        }
      }
      this.busy = null; void this.publish()
    }
  }
  // A reaction or a vote the connection could not settle goes back in the queue instead of onto the account: the same
  // selection under the same revision, after a growing wait.
  private async retried(action: StoredMessageAction, emitted: boolean, signal: AbortSignal, stage: string, failure: unknown): Promise<void> {
    // It may have applied after all. The receipt says so for certain, and then there is nothing left to send.
    if (emitted) {
      try { if (await this.resolve(action, signal) === 'done') { this.retries.delete(action.id); this.busy = null; void this.publish(); return } }
      catch (error) { recordRetry(action.kind, 'check', error) /* the canonical read may be unavailable too; treat it as one more unsettled attempt */ }
      if (!this.active(signal)) return
    }
    const attempt = (this.retries.get(action.id)?.attempt ?? 0) + 1, wait = Math.max(reactionRetryDelay(attempt), failure instanceof FloodWaited ? failure.waitMs : 0)
    recordRetry(action.kind, stage, failure, wait)
    this.retries.set(action.id, { attempt, at: Date.now() + wait })
    // 'queued' and no reason: the account is told nothing while the app is still trying, as on iOS and Android.
    await this.store({ kind: 'action-state', id: action.id, state: 'queued', reason: '' })
    this.busy = null; void this.publish()
  }
  async inspect(chatId: string, id: string): Promise<void> {
    if (this.task || !this.active(this.generation.signal)) throw new Error(tr('진행 중인 작업이 끝난 뒤 다시 시도해 주세요.'))
    const signal = this.generation.signal
    const task = (async () => {
      this.busy = id; void this.publish()
      const action = (await this.store<StoredMessageAction[]>({ kind: 'action-list' })).find(row => row.id === id && row.chatId === chatId)
      if (!action || action.state !== 'uncertain') return
      const result = await this.resolve(action, signal)
      // An edit or a delete that did not apply goes again only on this request: the identical conditional write. A
      // reaction or a vote the server does not show goes back into the queue under its revision.
      if (result !== 'done' && this.active(signal)) await this.store({ kind: 'action-state', id, state: 'queued', reason: '' })
    })()
    this.task = task
    try { await task } finally { this.task = null; this.busy = null; this.rerun = false; void this.publish(); this.kick() }
  }
  async dismiss(chatId: string, id: string): Promise<void> {
    if (this.task || !this.active(this.generation.signal)) throw new Error(tr('진행 중인 작업이 끝난 뒤 정리해 주세요.'))
    const task = (async () => {
      const action = (await this.store<StoredMessageAction[]>({ kind: 'action-list' })).find(row => row.id === id && row.chatId === chatId)
      if (action?.state === 'uncertain') throw new Error(tr('결과가 불명확한 작업은 먼저 기록을 확인해 주세요.'))
      if (action) await this.store({ kind: 'action-dismiss', id })
    })()
    this.task = task
    try { await task } finally { this.task = null; this.rerun = false; void this.publish(); this.kick() }
  }
  async close(): Promise<void> {
    this.closed = true; this.pause(); this.unschedule()
    await this.task?.catch(() => {}); await Promise.allSettled([...this.writes])
    this.views.clear()
  }
}
