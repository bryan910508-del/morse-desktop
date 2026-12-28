import { comparePosition, compareTop, type MessagePosition } from '../../shared/model'
import { noReadPosition, readCovers, readCursor, type ReadCursor } from '../../shared/read-receipts'
import type { FirestoreReader, WatchResumeToken } from '../network/firestore-rpc'
import { documents, firstPageSize, historyReadable, messagesQuery, pageSize, rawPosition, type FirestoreDocument, type ReadDialog, type WireObject } from '../network/firestore-values'
import { goneFromLatest } from '../media/deleted-photo-cache'
import { recordHistoryStep } from '../platform/history-diagnostics'
import { HistoryReader, type EarlyUnread } from './history-reader'
import type { KeptHistories, KeptHistory } from './kept-histories'

// #989 (user 12-26 «새로온 메시지가 바로 안보이고 몇초 있다가 생긴다»): what comes to a room that is closed is read as it comes and
// put with what is kept of the room, so the room opens on it. tdesktop's History takes every new message whether its room
// is open or not and is drawn whole in the frame it opens (history_widget.cpp showHistory → historyLoaded).
// One room at a time, a room at most once in half a second. Nothing here says a message was read.
// #1167: so are the rooms at the top of the list, once the list stands: a room opened first in a run, or after a lock, had nothing kept and was empty until
// the server answered. `aheadRooms`: how many of the list; `aheadWaiting`: how many wait at most.
export const aheadWaitMs = 500, aheadRooms = 15, aheadWaiting = 30
// The page around a first unread is read again, when more come, once it is this old: what it shows may have changed.
const aheadAgainMs = 10 * 60_000

export interface AheadHost {
  // Whether the room has something to read now, and may be read: false for one that is open, gone or not to be shown.
  wants(roomId: string): boolean
  read(roomId: string, signal: AbortSignal): Promise<void>
}
export class AheadQueue {
  private readonly waiting = new Map<string, ReturnType<typeof setTimeout> | null>()
  private readonly began = new Map<string, number>()
  private running: { roomId: string; abort: AbortController; again: boolean } | null = null
  // `longestMs`: a read with no answer by then ends — the line is down — and the next room goes.
  constructor(private readonly host: AheadHost, private readonly longestMs = 20_000) {}
  // `first`: before all that wait.
  ask(roomId: string, first = false): void {
    if (this.running?.roomId === roomId) { if (!first) this.running.again = true; return }
    if (this.waiting.has(roomId)) { if (first) this.front(roomId, this.waiting.get(roomId)!); return }
    if (!this.host.wants(roomId)) return
    if (this.waiting.size >= aheadWaiting) this.forget(this.waiting.keys().next().value!)
    const wait = (this.began.get(roomId) ?? 0) + aheadWaitMs - Date.now()
    if (wait <= 0) { if (first) this.front(roomId, null); else this.waiting.set(roomId, null); this.next(); return }
    const timer = setTimeout(() => { this.waiting.set(roomId, null); this.next() }, wait)
    timer.unref?.()
    this.waiting.set(roomId, timer)
  }
  private front(roomId: string, timer: ReturnType<typeof setTimeout> | null): void {
    const others = [...this.waiting].filter(([id]) => id !== roomId)
    this.waiting.clear(); this.waiting.set(roomId, timer)
    for (const [id, waits] of others) this.waiting.set(id, waits)
  }
  // The room is opened: what is being read of it is let end, and nothing more is asked.
  leave(roomId: string): void {
    const timer = this.waiting.get(roomId)
    if (timer) clearTimeout(timer)
    this.waiting.delete(roomId)
    if (this.running?.roomId === roomId) this.running.again = false
  }
  // The same, and what is being read of it is cut.
  forget(roomId: string): void {
    this.leave(roomId)
    if (this.running?.roomId === roomId) { this.running.abort.abort(); this.running = null; this.next() }
  }
  clear(): void {
    for (const timer of this.waiting.values()) if (timer) clearTimeout(timer)
    this.waiting.clear(); this.began.clear()
    this.running?.abort.abort(); this.running = null
  }
  private next(): void {
    if (this.running) return
    for (const [roomId, timer] of this.waiting) {
      if (timer) continue
      this.waiting.delete(roomId)
      if (!this.host.wants(roomId)) continue
      const run = this.running = { roomId, abort: new AbortController(), again: false }
      this.began.set(roomId, Date.now())
      const longest = setTimeout(() => { if (this.running !== run) return; run.abort.abort(); this.running = null; this.next() }, this.longestMs)
      longest.unref?.()
      void this.host.read(roomId, run.abort.signal).catch(error => { if (!run.abort.signal.aborted) recordHistoryStep('ahead-failed', error instanceof Error ? error.name : 'unknown') }).then(() => {
        clearTimeout(longest)
        if (this.running !== run) return
        this.running = null
        if (run.again) this.ask(roomId)
        this.next()
      })
      return
    }
  }
}

// The room's own newest line, by which a page of its messages is judged, not what the list shows in its place (held-messages.ts).
const topOf = (dialog: ReadDialog): NonNullable<ReadDialog['roomTop']> => dialog.roomTop ?? dialog.summary
const topKey = (dialog: ReadDialog): string => { const { top, topMessageId } = topOf(dialog); return top ? `${top.seconds}.${top.nanoseconds}.${topMessageId ?? ''}` : '' }

export interface HistoriesAheadHost {
  uid(): string
  kept: KeptHistories
  reader(): FirestoreReader | null
  // The room as the list has it now; null while it may not be read — open (unless `open`), locked, gone, or another account in the window.
  room(chatId: string, open?: true): ReadDialog | null
  hidden(chatId: string, messageId: string): boolean
}
// The chats' own part: the newest page of a room under the query it opens with, resumed from what is kept of it, and — where
// that page does not reach the first unread — the page around it.
export class HistoriesAhead {
  private readonly queue: AheadQueue
  // The newest line each room was last read for, and the messages the socket told of and no page has yet.
  private readonly done = new Map<string, string>()
  private readonly heard = new Map<string, string>()
  private readonly entries = new Map<string, EarlyUnread>()
  // The page on its way: a room opened meanwhile takes it instead of asking for it over again.
  private paging: { chatId: string; first: boolean; page: Promise<void> } | null = null
  constructor(private readonly host: HistoriesAheadHost) {
    this.queue = new AheadQueue({ wants: chatId => this.wants(chatId), read: (chatId, signal) => this.read(chatId, signal) })
    host.kept.cleared = () => this.clear()
  }
  // The socket's word that a message came.
  came(chatId: string, messageId: string): void {
    if (!this.host.room(chatId)) return
    this.heard.set(chatId, messageId); this.queue.ask(chatId)
  }
  // The list as it is now, newest first: the rooms at its top, those with something unread before the others.
  listed(dialogs: readonly { id: string; archived?: boolean; unreadCount: number }[]): void {
    const rooms = dialogs.filter(dialog => !dialog.archived).slice(0, aheadRooms)
    for (const { id } of [...rooms.filter(room => room.unreadCount > 0), ...rooms.filter(room => !(room.unreadCount > 0))]) this.queue.ask(id)
  }
  // The pointer is on the room's row: it is likely the next one opened.
  near(chatId: string): void { this.queue.ask(chatId, true) }
  // The room is opened. With nothing kept of it and its first page on its way, that page: the history starts on it once it is
  // here, as a request already sent answers sooner than another. What is kept is drawn at once and goes on by itself.
  opened(chatId: string): Promise<void> | null {
    this.heard.delete(chatId)
    const paging = this.paging?.chatId === chatId ? this.paging : null
    if (paging && !paging.first) { this.queue.forget(chatId); return null }
    this.queue.leave(chatId)
    return paging?.page ?? null
  }
  // The page around the room's first unread, read as its messages came; only for the read position it was read for.
  entry(chatId: string, cursor: ReadCursor): EarlyUnread | null {
    const entry = this.entries.get(chatId)
    this.entries.delete(chatId)
    return entry && entry.cursor.at === cursor.at && entry.cursor.id === cursor.id ? entry : null
  }
  clear(): void { this.queue.clear(); this.done.clear(); this.heard.clear(); this.entries.clear() }
  prune(has: (chatId: string) => boolean): void {
    for (const rooms of [this.done, this.heard, this.entries]) for (const chatId of [...rooms.keys()]) if (!has(chatId)) rooms.delete(chatId)
  }

  private wants(chatId: string): boolean {
    const dialog = this.host.room(chatId)
    if (!dialog || dialog.summary.kind === 'secret' || !historyReadable(dialog)) return false
    const kept = this.host.kept.peek(chatId, queryOf(dialog)), heard = this.heard.get(chatId)
    if (heard && !kept?.documents.some(doc => doc.name.endsWith(`/messages/${heard}`))) return true
    if (!topOf(dialog).top) return false
    // The page and the room's line are of one message, or not: newer ones came, or the newest was taken back.
    if (kept?.documents[0] && compareTop(topOf(dialog), rawPosition(kept.documents[0], chatId)) === 0) { this.done.delete(chatId); return false }
    return this.done.get(chatId) !== topKey(dialog)
  }

  private async read(chatId: string, signal: AbortSignal): Promise<void> {
    const reader = this.host.reader(), dialog = this.host.room(chatId)
    if (!reader || !dialog) return
    const query = queryOf(dialog), kept = this.host.kept.peek(chatId, query), unread = dialog.summary.unreadCount, heard = this.heard.get(chatId), key = topKey(dialog)
    // The page a room opens with: thirty, or a whole page where only that reaches the first unread. One kept goes on as it was asked for.
    const limit = kept?.limit ?? (unread >= firstPageSize && unread < pageSize ? pageSize : firstPageSize) + 1
    let here = (): void => {}
    const paging = this.paging = { chatId, first: !kept, page: new Promise<void>(done => { here = done }) }
    const next = await this.page(reader, dialog, query, kept, limit, signal, heard, key).finally(() => { if (this.paging === paging) this.paging = null; here() })
    const now = this.host.room(chatId)
    if (next && now && !signal.aborted) await this.around(reader, now, next, signal)
  }
  private async page(reader: FirestoreReader, dialog: ReadDialog, query: string, kept: KeptHistory | null, limit: number, signal: AbortSignal, heard: string | undefined, key: string): Promise<KeptHistory | null> {
    const chatId = dialog.summary.id
    const page = await latestPage(reader, { parent: `${documents}/chats/${chatId}`, structuredQuery: messagesQuery(dialog, undefined, limit) }, limit, kept, doc => rawPosition(doc, chatId), signal)
    if (signal.aborted) return null
    // Read for this line and this message: not again for them, whatever came of it.
    this.done.set(chatId, key)
    if (heard && this.heard.get(chatId) === heard) this.heard.delete(chatId)
    const now = this.host.room(chatId, true)
    // The room as it is now decides: its history cleared meanwhile, or the room gone, what was read is not of it any more.
    if (!page || !now || queryOf(now) !== query) return null
    if (!page.documents.length) { this.host.kept.take(chatId, query); return null }
    const next = renewed(kept, page, query, limit, chatId)
    this.host.kept.keep(chatId, next)
    recordHistoryStep('history-ahead', kept ? 'kept' : 'first')
    return next
  }

  // Where the page kept does not reach the read position the room opens around its first unread (session.ts jumpUnread): that
  // is found and read now too. It stays where it is as more come, so it is read once for a read position.
  private async around(reader: FirestoreReader, dialog: ReadDialog, page: KeptHistory, signal: AbortSignal): Promise<void> {
    const chatId = dialog.summary.id, cursor = dialog.summary.readPositions[this.host.uid()] ?? noReadPosition
    if (!(dialog.summary.unreadCount > 0)) { this.entries.delete(chatId); return }
    const had = this.entries.get(chatId)
    if (had && had.cursor.at === cursor.at && had.cursor.id === cursor.id && Date.now() - had.at < aheadAgainMs) return
    const shown = [...page.documents.slice(0, page.limit - 1), ...page.older ?? []]
    // The whole history: nothing lies further up.
    if (page.older?.length ? !page.hasMore : page.documents.length < page.limit) return
    if (shown.some(doc => readCovers(cursor, readCursor(rawPosition(doc, chatId))))) return
    const history = new HistoryReader(dialog, reader, () => {}, () => 0, messageId => this.host.hidden(chatId, messageId), () => false)
    const stop = (): void => history.close()
    signal.addEventListener('abort', stop, { once: true })
    // There from now on: the room opened meanwhile waits for these reads rather than for its own.
    const entry = history.unreadAhead(cursor, this.host.uid())
    this.entries.delete(chatId); this.entries.set(chatId, entry)
    while (this.entries.size > aheadRooms * 3) this.entries.delete(this.entries.keys().next().value!)
    try { if (!await entry.around && this.entries.get(chatId) === entry) this.entries.delete(chatId) }
    finally { signal.removeEventListener('abort', stop); history.close() }
  }
}

function queryOf(dialog: ReadDialog): string { return JSON.stringify({ ...messagesQuery(dialog), limit: undefined }) }

export interface Page { documents: FirestoreDocument[]; token: WatchResumeToken }
// The room's newest page as the server has it now, over the stream rooms' histories ride (FirestoreReader.historyTargets):
// one consistent snapshot with its token, and the listen ends. null: refused, or cut.
export function latestPage(reader: FirestoreReader, query: { parent: string; structuredQuery: WireObject }, limit: number, kept: Page | null,
  position: (doc: FirestoreDocument) => MessagePosition, signal: AbortSignal): Promise<Page | null> {
  return new Promise(done => {
    let rows: FirestoreDocument[] | null = null, stop = (): void => {}, over = false
    const end = (page: Page | null): void => { if (over) return; over = true; signal.removeEventListener('abort', cut); queueMicrotask(() => stop()); done(page) }
    const cut = (): void => end(null)
    if (signal.aborted) { done(null); return }
    signal.addEventListener('abort', cut, { once: true })
    stop = reader.watch({ query }, signal, {
      snapshot: entries => { rows = [...entries.values()].sort((left, right) => comparePosition(position(right), position(left))) },
      resumeToken: token => { if (rows) end({ documents: rows, token }) },
      reconnecting: () => { rows = null },
      state: state => { if (state === 'error') end(null); else if (state === 'loading') rows = null }
    }, limit, undefined, kept ? { token: kept.token, documents: new Map(kept.documents.map(doc => [doc.name, doc])) } : undefined, { shared: true })
  })
}

// What is kept of the room, with the page just read: what the new ones pushed out of it stays under it, up to a whole page, as
// long as the two still meet (history-reader.ts start · olderShown). A message deleted meanwhile is named for its picture to go.
export function renewed(kept: KeptHistory | null, page: Page, query: string, limit: number, chatId: string): KeptHistory {
  const live = limit - 1, position = (doc: FirestoreDocument): MessagePosition => rawPosition(doc, chatId)
  const next: KeptHistory = { query, limit, documents: page.documents, token: page.token }
  if (!kept) return next
  const gone = [...kept.gone ?? [], ...goneFromLatest(kept.documents, new Map(page.documents.map(doc => [doc.name, doc])), limit, position)]
  if (gone.length) next.gone = gone
  const shown = [...kept.documents.slice(0, live), ...kept.older ?? []], names = new Set(shown.map(doc => doc.name)), edge = page.documents[live - 1]
  if (!edge || page.documents.length <= live || !page.documents.slice(0, live).some(doc => names.has(doc.name))) return next
  const under = shown.filter(doc => comparePosition(position(doc), position(edge)) < 0), older = under.slice(0, Math.max(0, pageSize - live))
  if (older.length) { next.older = older; next.hasMore = older.length < under.length || (kept.older?.length ? kept.hasMore === true : kept.documents.length > live) }
  return next
}
