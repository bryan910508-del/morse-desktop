import { status } from '@grpc/grpc-js'
import { millisDown, type HistoryClearRequest, type HistoryClearUpTo } from '../../shared/history-clears'
import type { HistoryClearCommand, StoredHistoryClear } from '../storage/history-clear-table'
import { MorseCallableFailure } from '../network/morse-callable'
import { DocumentWriteFailure } from '../network/firestore-rpc'
import type { WireObject } from '../network/firestore-values'
import { recordRetry } from '../platform/connection-diagnostics'
import { tr } from '../../shared/i18n'

// A room's history cleared for everyone, carried out the way Telegram carries messages.deleteHistory (A4 contract,
// telegram-refs R-3): the boundary is fixed when the person presses and kept on the device with the request
// (MessagesController pending task with max_id), and the request goes again with that same boundary until the server
// answers — at once when the network comes back (network/reachability.ts), otherwise after 2 s doubling to a minute.
// The server takes the boundary as that message's own time and never moves a boundary back, so a request whose answer
// was lost can go again without clearing anything the person had not seen. That holds only on a server that takes a
// fixed boundary: one that answers with `applied` (A4 §7-2). Until one has, a request whose answer was lost is held,
// not sent again. A request that never left always goes again. The server's refusal ends the request.
// How «대화 삭제» reaches the server for a chat (session.ts deleteChat). B113: the official notice chat is cleared for its
// one reader by clearMorseChatHistory, which takes type 'system' (morse-release-authority.js:583-590) — its document is
// the server's alone (firestore.rules refuses a client delete or update), so neither a pair's history delete nor a
// document delete is sent; it leaves the list emptied and comes back with the next notice, as Telegram's 777000 does.
export type ChatDeleteRoute = 'hide' | 'direct-delete' | 'document' | 'service-clear'
export function chatDeleteRoute(dialog: { kind: string; service?: true }, forEveryone: boolean): ChatDeleteRoute {
  if (dialog.service) return 'service-clear'
  if (!forEveryone) return 'hide'
  return dialog.kind === 'direct' ? 'direct-delete' : 'document'
}
export function historyClearRetryDelay(attempt: number, kind?: HistoryClearRequest['kind']): number {
  // B327: a clear for me waits as Android's pending task does, 2 s doubling to five minutes (the account's hourly count).
  return Math.min(kind === 'chat-clear-me' ? 300000 : 60000, 2000 * 2 ** Math.max(0, attempt - 1))
}
// B327, the same on the three apps (review 10-13 03:4x): a clear for me ends only when the server says the request itself
// is wrong — a bad request, not this account's room, a secret chat, a room that does not exist. Anything else — no
// answer, a server without the callable yet (NOT_FOUND with no reason), the hourly count — goes again.
export function clearForMeRefused(error: MorseCallableFailure): boolean {
  if (error.delivery !== 'answered') return false
  return ['INVALID_ARGUMENT', 'PERMISSION_DENIED'].includes(error.status) || ['SECRET_CHAT', 'CHAT_MISSING', 'NOT_PARTICIPANT', 'INVALID_REQUEST', 'ACCOUNT_CHANGED'].includes(error.reason)
}

type Moment = { seconds: number; nanoseconds: number }
export interface InquiryRoomNow { made: Moment; clearedTo: Moment | null; version: WireObject }
export interface HistoryClearSession {
  // The newest message of a chat at or before `seen` (the room's last message as the person saw it), after the room's
  // current boundary; null when there is none.
  newest(chatId: string, seen: { seconds: number; nanoseconds: number }, signal: AbortSignal, mine?: boolean): Promise<{ id: string; seconds: number; nanoseconds: number } | null>
  call(name: string, data: Record<string, unknown>, signal: AbortSignal): Promise<Record<string, unknown>>
  // An inquiry room as the server has it now, null when there is no such room.
  inquiryRoom?(inquiryId: string, signal: AbortSignal): Promise<InquiryRoomNow | null>
  // Its newest message at or before a moment, and whether one lies after its boundary (all of them, without one).
  inquiryNewest?(inquiryId: string, at: Moment, signal: AbortSignal): Promise<({ id: string } & Moment) | null>
  inquiryLater?(inquiryId: string, clearedTo: Moment | null, signal: AbortSignal): Promise<boolean>
  // Its document's removal, only as it was read (`version`): anything sent to the room since has changed it.
  deleteInquiryRoom?(inquiryId: string, version: WireObject, signal: AbortSignal): Promise<void>
}
type Outcome = { done: number | null; left?: true } | { refused: string } | { again: unknown; held: boolean }
const callables: Record<HistoryClearRequest['kind'], string> = { 'chat-clear': 'clearMorseChatHistory', 'direct-delete': 'deleteDirectChatHistory',
  'inquiry-clear': 'clearMorseInquiryHistory', 'inquiry-delete': 'clearMorseInquiryHistory', 'chat-clear-me': 'clearMorseHistoryForMe' }
const failure = (kind: HistoryClearRequest['kind']): string => kind === 'direct-delete' ? tr('대화를 삭제하지 못했습니다.') : kind === 'inquiry-delete' ? tr('문의를 삭제하지 못했습니다.') : tr('대화 기록을 삭제하지 못했습니다.')
// Whether a request may go now: a held one only with its boundary, once the server is known to take one.
const sendable = (row: StoredHistoryClear, applies: boolean): boolean => row.state === 'queued' || (applies && row.request.upTo !== null)

// How often a room that changed between its read and its removal is read again at once, before the queue's own wait.
const removalLooks = 3

export class HistoryClears {
  private rows: StoredHistoryClear[] = []
  private applies = false
  private loaded = false
  private closed = false
  private task: Promise<void> | null = null
  private rerun = false
  private generation = new AbortController()
  private readonly retries = new Map<string, { attempt: number; at: number }>()
  // Whoever pressed waits for the first try only: 'done', or 'unconfirmed' while the queue carries on.
  private readonly waiting = new Map<string, { resolve(value: 'done' | 'unconfirmed'): void; reject(error: Error): void }>()
  private wake: ReturnType<typeof setTimeout> | null = null
  // #867: rooms whose deletion is over and which stay, for what was sent there after it was pressed or because this person wrote in them again
  // (channel-outcome.ts asks).
  private readonly left = new Set<string>()

  constructor(private readonly allowed: () => void, private readonly store: <T>(command: HistoryClearCommand) => Promise<T>,
    private readonly open: () => HistoryClearSession,
    // A request that is over: the server's boundary in milliseconds when it cleared, null when there was nothing to clear.
    private readonly settled: (request: HistoryClearRequest, cutoff: number | null, done: boolean) => void = () => {}) {}

  async load(): Promise<void> {
    await this.reload()
    this.loaded = true
    this.kick()
  }
  // A new clear for a room replaces one of the same kind still waiting there: its boundary is later.
  async enqueue(request: HistoryClearRequest): Promise<'done' | 'unconfirmed'> {
    if (this.closed) throw new Error(tr('계정이 변경되었습니다.'))
    if (!this.loaded) await this.load()
    this.left.delete(request.targetId)
    const replaces = this.rows.filter(row => row.request.kind === request.kind && row.request.targetId === request.targetId).map(row => row.request.id)
    await this.store({ kind: 'history-clear-put', request, replaces, createdAt: Date.now() })
    for (const id of replaces) { this.retries.delete(id); this.answer(id, 'unconfirmed') }
    const first = new Promise<'done' | 'unconfirmed'>((resolve, reject) => this.waiting.set(request.id, { resolve, reject }))
    await this.reload(); this.kick()
    // Not connected, or the screen locked: it is kept and goes when the queue can send.
    if (!this.active(this.generation.signal)) this.answer(request.id, 'unconfirmed')
    return first
  }
  // Kept and sent like enqueue, without waiting for the first try: B327's old local boundaries, put once each.
  async put(request: HistoryClearRequest): Promise<void> {
    if (this.closed) throw new Error(tr('계정이 변경되었습니다.'))
    if (!this.loaded) await this.load()
    const replaces = this.rows.filter(row => row.request.kind === request.kind && row.request.targetId === request.targetId).map(row => row.request.id)
    await this.store({ kind: 'history-clear-put', request, replaces, createdAt: Date.now() })
    for (const id of replaces) { this.retries.delete(id); this.answer(id, 'unconfirmed') }
    await this.reload(); this.kick()
  }
  waits(kind: HistoryClearRequest['kind'], targetId: string): boolean { return this.rows.some(row => row.request.kind === kind && row.request.targetId === targetId) }
  // Whether what waits has been read from this device yet.
  get known(): boolean { return this.loaded }
  // #1166: what waits for this room goes now, and this waits until the server has it: had it back before that, the room would be deleted once more.
  // False: it did not go. A store that cannot be read has nothing in it that could go later either.
  async through(kind: HistoryClearRequest['kind'], targetId: string): Promise<boolean> {
    if (!this.loaded) await this.load().catch(() => {})
    const rows = this.rows.filter(row => row.request.kind === kind && row.request.targetId === targetId)
    if (!rows.length) return true
    if (!this.active(this.generation.signal)) return false
    const answers = rows.map(({ request: { id } }) => new Promise<boolean>(resolve => {
      const before = this.waiting.get(id)
      this.retries.delete(id)
      this.waiting.set(id, { resolve: value => { before?.resolve(value); resolve(value === 'done') }, reject: error => { before?.reject(error); resolve(true) } })
    }))
    this.kick()
    return (await Promise.all(answers)).every(Boolean)
  }
  stayed(targetId: string): boolean { return this.left.has(targetId) }
  // Written in again before its deletion went: the room is wanted, so what still waits for it does not go any more.
  async withdraw(kind: HistoryClearRequest['kind'], targetId: string): Promise<void> {
    const rows = this.rows.filter(row => row.request.kind === kind && row.request.targetId === targetId)
    if (!rows.length) return
    if (kind === 'inquiry-delete') this.left.add(targetId)
    // At once, before the store: one being carried out looks here between its steps.
    this.rows = this.rows.filter(row => !rows.includes(row))
    for (const row of rows) await this.store({ kind: 'history-clear-remove', id: row.request.id })
    await this.reload()
    for (const row of rows) { this.retries.delete(row.request.id); this.answer(row.request.id, 'unconfirmed') }
  }
  // The network is back: what waits goes now, its waits started over.
  retryNow(): void { this.retries.clear(); this.unschedule(); this.kick() }
  pause(): void {
    this.generation.abort(); this.generation = new AbortController(); this.retries.clear(); this.unschedule()
    for (const id of [...this.waiting.keys()]) this.answer(id, 'unconfirmed')
  }
  resume(): void { this.kick() }
  async close(): Promise<void> {
    this.closed = true; this.pause()
    await this.task?.catch(() => {})
  }

  private async reload(): Promise<void> {
    const list = await this.store<{ applies: boolean; rows: StoredHistoryClear[] }>({ kind: 'history-clear-list' })
    this.rows = list.rows; this.applies = list.applies
  }
  private answer(id: string, value: 'done' | 'unconfirmed' | Error): void {
    const waiter = this.waiting.get(id)
    if (!waiter) return
    this.waiting.delete(id)
    if (value instanceof Error) waiter.reject(value); else waiter.resolve(value)
  }
  private unschedule(): void { if (this.wake) { clearTimeout(this.wake); this.wake = null } }
  private active(signal: AbortSignal): boolean {
    if (this.closed || signal.aborted) return false
    try { this.allowed(); return true } catch { return false }
  }
  private kick(): void {
    if (!this.loaded || !this.active(this.generation.signal)) return
    if (this.task) { this.rerun = true; return }
    const task = this.drain(this.generation.signal)
    this.task = task
    void task.catch(() => {}).finally(() => {
      if (this.task !== task) return
      this.task = null
      if (this.rerun) { this.rerun = false; this.kick() }
    })
  }
  private next(now: number): StoredHistoryClear | null {
    return this.rows.find(row => sendable(row, this.applies) && (this.retries.get(row.request.id)?.at ?? 0) <= now) ?? null
  }
  private async drain(signal: AbortSignal): Promise<void> {
    while (this.active(signal)) {
      // One look at the clock for the whole step (inquiry-sends.ts drain).
      const now = Date.now(), row = this.next(now)
      if (!row) {
        const due = this.rows.filter(item => sendable(item, this.applies)).map(item => this.retries.get(item.request.id)?.at ?? 0).filter(at => at > now)
        this.unschedule()
        if (due.length) this.wake = setTimeout(() => { this.wake = null; this.kick() }, Math.max(50, Math.min(...due) - now))
        return
      }
      await this.attempt(row.request, signal)
      await this.reload()
    }
  }
  private async attempt(request: HistoryClearRequest, signal: AbortSignal): Promise<void> {
    let outcome: Outcome, sent = request
    try { ({ outcome, sent } = await this.perform(request, signal)) }
    catch (error) { outcome = { again: error, held: false } }
    if (!this.active(signal) && !('done' in outcome) && !('refused' in outcome)) return
    if ('done' in outcome) {
      if (outcome.left) this.left.add(request.targetId)
      await this.store({ kind: 'history-clear-remove', id: request.id })
      this.retries.delete(request.id); this.settled(sent, outcome.done, true); this.answer(request.id, 'done')
    } else if ('refused' in outcome) {
      await this.store({ kind: 'history-clear-remove', id: request.id })
      this.retries.delete(request.id); this.settled(sent, null, false); this.answer(request.id, new Error(outcome.refused))
    } else {
      const attempt = (this.retries.get(request.id)?.attempt ?? 0) + 1
      recordRetry(`history-${request.kind}`, 'send', outcome.again, outcome.held ? undefined : historyClearRetryDelay(attempt, request.kind))
      if (outcome.held) await this.store({ kind: 'history-clear-update', request: sent, state: 'held' })
      this.retries.set(request.id, { attempt, at: Date.now() + historyClearRetryDelay(attempt, request.kind) })
      this.answer(request.id, 'unconfirmed')
    }
  }
  // «문의 삭제»: every step may be done twice, so it goes again until the room is not there — but only that room. The one read first tells the room asked to
  // go from one made after it under the same id (channel_subscriber), and one written in again meanwhile was taken out of the queue (withdraw).
  // #867: and only what was there when it was pressed, as Telegram's max_id: it may go hours later. The history goes up to that message; a room with a
  // message after it stays with that one alone, and says nothing. Every message changes the room's document in its own commit (sendMorseInquiryMessage,
  // the auto-delete notice, scheduled ones), so a removal bound to the document as read before the look for later ones misses none.
  private async deleteInquiry(session: HistoryClearSession, request: HistoryClearRequest, signal: AbortSignal): Promise<{ outcome: Outcome; sent: HistoryClearRequest }> {
    const id = request.targetId
    let sent = request
    const there = async (): Promise<InquiryRoomNow | null> => {
      const now = await session.inquiryRoom!(id, signal)
      return now && now.made.seconds === request.seen?.seconds && now.made.nanoseconds === request.seen.nanoseconds ? now : null
    }
    const over = (left = false): { outcome: Outcome; sent: HistoryClearRequest } => ({ outcome: { done: null, ...(left ? { left: true as const } : {}) }, sent })
    try {
      if (!await there()) return over()
      if (!sent.upTo && sent.last) {
        const newest = await session.inquiryNewest!(id, sent.last, signal)
        if (newest) {
          sent = { ...sent, upTo: { messageId: newest.id, createdAtMillis: millisDown(newest) } }
          await this.store({ kind: 'history-clear-update', request: sent, state: 'queued' })
        }
      }
      // No message when it was pressed: nothing to clear, and a call without a boundary would clear up to now.
      if (sent.upTo) await session.call(callables['inquiry-delete'], { inquiryId: id, upTo: sent.upTo }, signal)
      let changed: unknown = null
      for (let look = 0; look < removalLooks; look++) {
        const now = await there()
        if (!now) return over()
        if (await session.inquiryLater!(id, now.clearedTo, signal)) return over(true)
        if (!this.waits('inquiry-delete', id)) return over()
        try { await session.deleteInquiryRoom!(id, now.version, signal); return over() }
        catch (error) {
          // Not as it was read any more: read again from the start of this step.
          if (!(error instanceof DocumentWriteFailure) || ![status.FAILED_PRECONDITION, status.NOT_FOUND].includes(error.code)) throw error
          changed = error
        }
      }
      return { outcome: { again: changed, held: false }, sent }
    } catch (error) {
      const refused = error instanceof MorseCallableFailure ? error.delivery === 'answered' : error instanceof DocumentWriteFailure && error.code === status.PERMISSION_DENIED
      if (!refused) return { outcome: { again: error, held: false }, sent }
      // Refused because the other side deleted it first: it is gone, as asked.
      try { return await there() ? { outcome: { refused: failure(request.kind) }, sent } : over() } catch { return { outcome: { again: error, held: false }, sent } }
    }
  }
  private async perform(request: HistoryClearRequest, signal: AbortSignal): Promise<{ outcome: Outcome; sent: HistoryClearRequest }> {
    const session = this.open()
    if (request.kind === 'inquiry-delete') return this.deleteInquiry(session, request, signal)
    let sent = request
    // The first send finds the message the person saw last and keeps it: every later send carries the same boundary.
    // B327: a clear for me looks past this device's own boundary, which it has drawn already.
    if (!sent.upTo && sent.seen && sent.kind !== 'inquiry-clear') {
      const newest = await session.newest(sent.targetId, sent.seen, signal, sent.kind === 'chat-clear-me')
      // Nothing left at or before what the person saw: the room is already cleared that far.
      if (!newest) return { outcome: { done: null }, sent }
      const upTo: HistoryClearUpTo = { messageId: newest.id, createdAtMillis: millisDown(newest) }
      sent = { ...sent, upTo }
      await this.store({ kind: 'history-clear-update', request: sent, state: 'queued' })
    }
    const data: Record<string, unknown> = sent.kind === 'inquiry-clear' ? { inquiryId: sent.targetId }
      : sent.kind === 'chat-clear-me' ? { kind: 'chat', roomId: sent.targetId, removeRow: sent.removeRow === true } : { chatId: sent.targetId }
    if (sent.upTo) data.upTo = sent.upTo.messageId === null ? { createdAtMillis: sent.upTo.createdAtMillis } : sent.upTo
    try {
      const result = await session.call(callables[sent.kind], data, signal)
      if (typeof result.applied === 'boolean' && !this.applies) { this.applies = true; await this.store({ kind: 'history-clear-server-applies' }).catch(() => {}) }
      return { outcome: { done: typeof result.cutoff === 'number' && Number.isFinite(result.cutoff) ? result.cutoff : null }, sent }
    } catch (error) {
      if (error instanceof MorseCallableFailure && (sent.kind === 'chat-clear-me' ? clearForMeRefused(error) : error.delivery === 'answered')) return { outcome: { refused: failure(sent.kind) }, sent }
      // An answer lost: sent again only with a boundary, and only to a server known to take one. A clear for me is never
      // held: its server takes the same boundary twice as once (clearMorseHistoryForMe answers `applied: false`).
      const uncertain = error instanceof MorseCallableFailure && error.uncertain
      return { outcome: { again: error, held: uncertain && sent.kind !== 'chat-clear-me' && !(this.applies && sent.upTo) }, sent }
    }
  }
}
