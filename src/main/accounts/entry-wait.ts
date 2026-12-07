import type { HistorySnapshot, MessagePosition } from '../../shared/model'
import type { ReadCursor } from '../../shared/read-receipts'
import { tr } from '../../shared/i18n'
import { ReadFailure } from '../network/firestore-values'
import { reachability } from '../network/reachability'
import { recordHistoryStep } from '../platform/history-diagnostics'
import { JumpFailure } from './history-reader'

// B598 gap 2 (reports/desktop/2026-11-12-b598-gap2-plan.md §3 (나), review 11-12 08:4x): a notice's message that could
// not be read for the network. tdesktop's request around it waits for the connection and opens there once it comes
// (firstLoadMessages → getReadyFor, history_widget.cpp:3259-3272, history.cpp:3114-3115; MTProto resends what it had
// sent, mtproto/session.cpp:324-341). Here the room shows the page it has meanwhile (B597: the screen is not emptied)
// with a notice that says so, and goes to the message once, the next time its live listen is current — unless the
// person has moved in that room (a jump, the newest, their own scrolling) or left it. A second failure is let go.
export interface WaitingHistory {
  readonly moves: number
  nextLive(): Promise<void>
  // B606 덧 #5: a page being read holds the window (reads and jumps refuse while it does).
  idle(): Promise<void>
  messageTarget(messageId: string): Promise<MessagePosition | null>
  // #5-D: the first unread after a read position, for an unread entry waiting the same way.
  unreadTarget(cursor: ReadCursor, self: string): Promise<MessagePosition | null>
  // Review 19:3x ② (B606 #3): the first message at or after a time — the read position's, when no first unread is found.
  dateTarget?(at: number): Promise<MessagePosition | null>
  jump(target: MessagePosition, entry?: 'unread' | 'read'): Promise<HistorySnapshot>
  // Self-review 3 M1: whether a wait for this history's unread entry is armed. The window holds reading while it is (B617)
  // and lets go once it is not, however the wait ended.
  unreadWaiting(waiting: boolean): void
  // Self-review 16 F4: the person moved while this wait's late jump is on its way — it is cut, as ↓ cuts one (latest).
  letEntryGo?(): void
}
interface Wait { history: WaitingHistory; find: () => Promise<MessagePosition | null>; moves: number; entry?: 'unread'; jumpEntry?: () => 'unread' | 'read'
  // Review 21:4x (SR16 P4): ends this wait's word from the network (liveOrBack) once it is no longer held.
  stop: AbortController }

// Review 21:4x (self-review 16 P4, contract inquiry-read-entry-1217 R3): a read that met no network is tried again on whichever
// comes first — the live listen current again, or the network said to be back (reachability.ts, reconnect-now 047e2f7).
// tdesktop sends again every request it had no answer to as soon as its connection is up (mtproto/session_private.cpp:2655-2659
// authKeyChecked → resendAll :2354-2372), whatever the history hears; a quiet room whose listen stayed up while only the read
// failed never hears a next live. The word is listened for until either comes or `stop` aborts; the live still answers after.
export function liveOrBack(live: Promise<void>, stop: AbortSignal): Promise<'live' | 'back'> {
  return new Promise(done => {
    let unsubscribe = (): void => {}
    const end = (how: 'live' | 'back'): void => { unsubscribe(); stop.removeEventListener('abort', unsubscribe); done(how) }
    if (!stop.aborted) {
      unsubscribe = reachability.subscribe(() => end('back'))
      stop.addEventListener('abort', unsubscribe, { once: true })
    }
    void live.then(() => end('live'))
  })
}

export function entryNetworkFailure(error: unknown): boolean {
  return (error instanceof ReadFailure && error.code === 'network') || (error instanceof JumpFailure && error.code === 'network')
}
// Review 12:40 (contract inquiry-read-entry-1217 R3 덧 · B610's passing errors, the three apps alike): an inquiry room's entry
// is read again once live only for what may pass by itself — UNAVAILABLE · DEADLINE_EXCEEDED · RESOURCE_EXHAUSTED · ABORTED
// · INTERNAL, the transport with no status, the token step's network (B612, reason 'auth'). UNAUTHENTICATED is renewed and
// asked once more where it is read (firestore-rpc.ts getDocument · query, 4032b72); after that it is a refusal. The
// statuses that would say the same thing again — UNKNOWN · CANCELLED · NOT_FOUND and the rest the server answers with — are
// not waited for, though the transport reports them as ReadFailure('network') with the status as its reason (failure()):
// the room holds its reading and says so ('failed', review 10:5x D-2).
// Self-review 19 F1: a chat's entry keeps entryNetworkFailure. It has no such hold — a failed jumpUnread opens the room at
// its end with nothing held (history-widget.tsx settle), whose bottom read reads the unread above it — so an UNKNOWN there
// is still waited for, until the review decides a chat's hold (B610).
const answeredAgain = new Set(['UNKNOWN', 'CANCELLED', 'NOT_FOUND', 'INVALID_ARGUMENT', 'ALREADY_EXISTS', 'OUT_OF_RANGE', 'UNIMPLEMENTED', 'DATA_LOSS'])
export function entryPassingFailure(error: unknown): boolean {
  return error instanceof ReadFailure && error.code === 'network' && !answeredAgain.has(error.reason.split('/')[0]!)
}

export class EntryWait {
  private wait: Wait | null = null
  // Self-review 16 F4 (review 21:5x ②): the wait whose jump is on its way — no longer held (a new one may be), but the
  // person's own move in that room (their scroll, a send: the window's release → drop) still cuts it, so a room the person
  // took elsewhere meanwhile is not moved after them. ↓ already did (latest → cancelPage).
  private jumping: Wait | null = null
  // selected: the history on screen now (AccountSession.selected); a wait for another one is let go.
  constructor(private readonly selected: () => WaitingHistory | null) {}
  get waiting(): boolean { return this.wait !== null }
  // The error the notice's jump answers with; the history goes to the message when it is live again.
  arm(history: WaitingHistory, messageId: string): Error {
    this.hold(history, () => history.messageTarget(messageId), 'armed')
    return new Error(tr('메시지로 이동하지 못했습니다. 연결되면 그 메시지로 이동합니다.'))
  }
  // #5-D (reports/desktop/2026-11-12-android-findings-crosscheck.md ②, review 22:3x): the read around the first unread met
  // no network. tdesktop's request waits for the connection (MTProto resends it) and opens at the first unread then; here
  // the window waits too (nothing drawn, or the tail after 15 s) and the history reads around it once when live again.
  // Nothing is said, as tdesktop says nothing for an unread entry.
  // Review 19:3x ② (self-review 15 F1): found nothing after the read position while the room still counts unread
  // (`stillUnread`), the wait goes to the read position itself, as the jump does when live (session.ts jumpUnread) —
  // not the tail, whose bottom read would read the unread above it never shown.
  armUnread(history: WaitingHistory, cursor: ReadCursor, self: string, stillUnread: () => boolean = () => false): void {
    let read = false
    this.hold(history, async () => {
      read = false
      const target = await history.unreadTarget(cursor, self)
      if (target || !history.dateTarget || !stillUnread()) return target
      const at = await history.dateTarget(cursor.at)
      read = at !== null
      return at
    }, 'armed-unread', 'unread', () => read ? 'read' : 'unread')
  }
  // entry: the window this wait's jump publishes is marked as the unread entry's (self-review 2 #2), so the window opens it
  // under the divider and no other focus is taken for it.
  private hold(history: WaitingHistory, find: () => Promise<MessagePosition | null>, step: string, entry?: 'unread', jumpEntry?: () => 'unread' | 'read'): void {
    const wait: Wait = { history, find, moves: history.moves, entry, jumpEntry, stop: new AbortController() }
    const before = this.wait
    this.wait = wait
    if (before) this.ended(before)
    if (entry === 'unread' && !(before?.entry === 'unread' && before.history === history)) history.unreadWaiting(true)
    recordHistoryStep('entry-wait', step)
    this.listen(wait)
  }
  private listen(wait: Wait): void { void liveOrBack(wait.history.nextLive(), wait.stop.signal).then(how => this.retry(wait, how)) }
  // A new notice's jump, the person's own move in the room (나-4), or the room left.
  drop(history?: WaitingHistory): void {
    const wait = this.wait
    if (wait && (!history || wait.history === history)) { this.wait = null; recordHistoryStep('entry-wait', 'dropped'); this.ended(wait) }
    const jumping = this.jumping
    if (jumping && (!history || jumping.history === history)) { this.jumping = null; recordHistoryStep('entry-wait', 'let go'); jumping.history.letEntryGo?.() }
  }
  // Self-review 3 M1: a wait no longer the one held. Its history hears that its unread wait is over — unless another unread
  // wait for the same history took its place.
  private ended(wait: Wait): void {
    wait.stop.abort()
    if (wait.entry === 'unread' && !(this.wait?.entry === 'unread' && this.wait.history === wait.history)) wait.history.unreadWaiting(false)
  }
  private stays(wait: Wait): boolean {
    return this.wait === wait && this.selected() === wait.history && wait.history.moves === wait.moves
  }
  private async retry(wait: Wait, how: 'live' | 'back' = 'live'): Promise<void> {
    if (this.wait !== wait) return
    let again = false
    try {
      if (!this.stays(wait)) { recordHistoryStep('entry-wait', 'left'); return }
      // B606 덧 #5: a page read the window started by itself (a short tail reading older) is waited for once.
      await wait.history.idle()
      if (!this.stays(wait)) { recordHistoryStep('entry-wait', 'left'); return }
      const target = await wait.find()
      if (!target || !this.stays(wait)) { recordHistoryStep('entry-wait', target ? 'left' : 'missing'); return }
      await wait.history.idle()
      if (!this.stays(wait)) { recordHistoryStep('entry-wait', 'left'); return }
      this.wait = null
      this.jumping = wait
      // The jump publishes its window (history-changed with the message in focus); the room centres and marks it.
      await wait.history.jump(target, wait.jumpEntry?.() ?? wait.entry)
      recordHistoryStep('entry-wait', 'jumped')
    } catch (error) {
      // Review 21:4x: the network was said to be back but the read still met none (the word came before the connection
      // could carry it) — still held, it waits for the next word, as tdesktop's request waits until it is answered. After
      // a live a second failure is let go, as before (B598 gap 2).
      if (how === 'back' && this.wait === wait && entryNetworkFailure(error)) { again = true; recordHistoryStep('entry-wait', 'again'); this.listen(wait); return }
      recordHistoryStep('entry-wait', 'failed')
    } finally {
      if (!again) {
        if (this.wait === wait) this.wait = null
        if (this.jumping === wait) this.jumping = null
        // The late move has published its window by now (still marked as the unread entry's); then the wait is over.
        this.ended(wait)
      }
    }
  }
}
