// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { comparePosition, positionAt, type MessagePosition } from '../../shared/model'
import { compareReadTime, type FirestoreReader, type WatchReadTime, type WatchResumeToken } from '../network/firestore-rpc'
import { documents, pageQuery, positionValue, ReadFailure, timestamp, type FirestoreDocument, type WireObject } from '../network/firestore-values'
import { readCovers, readCursor, type ReadCursor } from '../../shared/read-receipts'
import { recordHistoryStep } from '../platform/history-diagnostics'
import { RowGroups } from './row-groups'

// Plan 2026-11-15-inquiry-older-pages (review 13:4x): an open inquiry room's messages as a window over the room, as a
// chat's history is one (history-reader.ts) and as tdesktop's RepliesList is one over a thread (data_replies_list.cpp):
// the newest 300 live (every app listens to that many, ChannelInquiryService.listenToMessages), older pages read from the
// window's oldest row (RepliesList::loadBefore :584-628), and those older rows kept live by document watches (B546).
// - following: the window is the live page.
// - attached: the live page and older rows read above it; new messages are still added below (tdesktop
//   `_skippedAfter == 0`, applyUpdate :489-492).
// - neither: the window does not reach the newest (it gave up its newest rows past the limit); new messages are not
//   added, and «최근 메시지로 이동» goes back to the live page (latest).
export const inquiryLiveLimit = 300
// Self-review 7 R1 (review 15:3x): a page as a chat's (firestore-values.ts pageSize 80) — FirestoreReader.query takes at most
// 81 rows an answer (firestore-rpc.ts:1131), so a page of 120 + 1 failed in every room of more than 381 messages. iOS and
// Android read 120 a page; that is each app's own page size, not a server contract, so Desktop's is its own too.
export const inquiryPageSize = 80
// The window holds at most this many rows — the room's list draws every row it has.
export const inquiryWindowLimit = 600
// S2: a window read around a message holds this many each side of it (tdesktop loadAround, kMessagesPerPage / 2).
export const inquiryAroundHalf = 60
// S2: the first unread is looked for in at most this many pages of this many rows after the read position (a chat's
// history-reader.ts unreadTarget, B606 덧 #3).
const unreadPages = 3, unreadPageRows = 20

export interface InquiryWindow {
  // There may be older messages than the window's oldest; the window does not reach the newest.
  hasMore: boolean; newerAvailable: boolean
  // The window's oldest and newest rows, as the server orders them (createdAt, then the document id).
  before: MessagePosition | null; after: MessagePosition | null
}
export interface InquiryHistoryEvents {
  // The rows or the window changed.
  changed(): void
  // The live page's own state (its first snapshot, a reconnect, an error).
  state(state: 'loading' | 'ready' | 'error', error?: ReadFailure): void
}

// A message without a time yet sorts as the newest, where the server's answer will put it.
const unknownTime = 253402300800
// A room row's place in the server's order (createdAt, then the document id) — the window's and its search's.
export function inquiryRowPosition(doc: FirestoreDocument): MessagePosition {
  const id = doc.name.slice(doc.name.lastIndexOf('/') + 1), raw = doc.fields.createdAt?.timestampValue
  if (!raw) return { seconds: unknownTime, nanoseconds: 0, id }
  return timestamp(raw, id)
}
// #479: a room's live page as it was when the room closed, with the resume token of its last snapshot and the room document as
// last known — the chat rooms' KeptHistory (kept-histories.ts, B87). Opened again, the room is drawn from it at once and its
// listen asks only for what changed since; the room document is a copy that may be behind, as the list's is.
export interface KeptInquiry { documents: FirestoreDocument[]; token: WatchResumeToken; room: FirestoreDocument }
export class InquiryHistory {
  rows = new Map<string, FirestoreDocument>()
  window: InquiryWindow = { hasMore: false, newerAvailable: false, before: null, after: null }
  private top: FirestoreDocument[] = []
  private readonly abort = new AbortController()
  private readonly signal: AbortSignal
  private readonly parent: string
  private readonly readAt = new WeakMap<FirestoreDocument, WatchReadTime>()
  private readonly rowGroups: RowGroups
  private stopTail: (() => void) | null = null
  private ready = false
  private closed = false
  private following = true
  private attached = false
  private paging: Promise<void> | null = null
  private pageAbort: AbortController | null = null
  private epoch = 0
  // #479: the resume token of the live page's last snapshot, and whether what is shown is a kept page no live snapshot has met yet.
  private token: WatchResumeToken | null = null
  private keptShown = false
  constructor(private readonly reader: FirestoreReader, readonly inquiryId: string, private readonly cutoff: () => number | null,
    signal: AbortSignal, private readonly events: InquiryHistoryEvents) {
    this.signal = AbortSignal.any([signal, this.abort.signal])
    this.parent = `${documents}/channelInquiries/${inquiryId}`
    this.rowGroups = new RowGroups({ reader, signal: this.signal, pageSize: inquiryPageSize,
      rows: () => this.rows, readTime: doc => this.readAt.get(doc), stamp: (docs, readTime) => this.stamp(docs, readTime),
      active: () => !this.closed, publish: () => this.publish(), fail: error => this.rowsFailed(error) })
  }
  get isReady(): boolean { return this.ready }
  // Review 08:1x (a chat's nextLive, history-reader.ts:74): the next time the live page is current — a room whose first
  // unread met no network reads it again then. Closed, at once (the room checks it is still open).
  private liveWaiters: Array<() => void> = []
  // Review 11:1x ②: a live page whose watch ended in 'error' (refused — it is not listened to again) is never current again;
  // what waits for it is let go, as a chat's nextLive is when its reader fails (history-reader.ts:74 · :298).
  private watchFailed = false
  get failed(): boolean { return this.watchFailed }
  // Self-review 16 F1: closed (a lock, the room left) — its nextLive answers at once.
  get isClosed(): boolean { return this.closed }
  nextLive(): Promise<void> { return this.closed || this.watchFailed ? Promise.resolve() : new Promise(done => this.liveWaiters.push(done)) }
  private releaseLive(): void { const waiters = this.liveWaiters; this.liveWaiters = []; for (const done of waiters) done() }
  get isPaging(): boolean { return this.paging !== null }

  // ChannelInquiryService.listenToMessages: the latest 300 messages.
  // #479: a kept page is drawn at once and its listen resumes from its token; what it shows may be behind until the first
  // live snapshot (isKept), so the room decides no entry and no read on it before then.
  start(kept?: { documents: FirestoreDocument[]; token: WatchResumeToken }): void {
    if (this.closed) return
    const structuredQuery = pageQuery(this.parent, null, 'older', null, inquiryLiveLimit)
    if (kept && !this.stopTail && kept.documents.length) {
      this.top = this.sorted(kept.documents); this.token = kept.token; this.keptShown = true
      this.rows = new Map(this.top.map(doc => [doc.name, doc]))
      this.window = { ...this.window, hasMore: this.top.length >= inquiryLiveLimit, newerAvailable: false, before: this.edge(this.top.at(-1)) }
      this.ready = true
      recordHistoryStep('inquiry-kept', String(this.top.length))
      this.publish()
    }
    const resume = kept && this.keptShown ? { token: kept.token, documents: new Map(kept.documents.map(doc => [doc.name, doc])) } : undefined
    this.stopTail = this.reader.watch({ query: { parent: this.parent, structuredQuery } }, this.signal, {
      resumeToken: token => { if (!this.closed) this.token = token },
      snapshot: (entries, readTime) => {
        if (this.closed) return
        this.keptShown = false
        this.stamp(entries.values(), readTime)
        this.top = this.sorted(entries.values())
        if (this.following) {
          this.rows = new Map(this.top.map(doc => [doc.name, doc]))
          this.window = { ...this.window, hasMore: this.top.length >= inquiryLiveLimit, newerAvailable: false, before: this.edge(this.top.at(-1)) }
        } else if (this.attached) {
          // The live page replaces only its own rows; the older ones the window holds stay with their watches. It does
          // not reach above the window's oldest row (history-reader.ts, B184 cond. 2).
          const oldest = this.sorted(this.rows.values()).at(-1)
          const page = this.top.filter(doc => !oldest || comparePosition(this.position(doc), this.position(oldest)) >= 0)
          const names = new Set(page.map(doc => doc.name)), edge = page.at(-1)
          const older = edge ? [...this.rows.values()].filter(doc => !names.has(doc.name) && comparePosition(this.position(doc), this.position(edge)) < 0) : [...this.rows.values()]
          // Self-review 7 R6: it holds the newest 600 as new messages come, as a page read up does; what it gives up can
          // be read up again.
          const all = this.sorted([...page, ...older]), kept = all.slice(0, inquiryWindowLimit)
          this.rows = new Map(kept.map(doc => [doc.name, doc]))
          this.window = { ...this.window, newerAvailable: false, ...(all.length > kept.length ? { hasMore: true, before: this.position(kept.at(-1)!) } : {}) }
        } else this.window = { ...this.window, newerAvailable: true }
        this.ready = true
        this.observeRows(); this.publish()
      },
      // The room's messages stay on screen while their watch reconnects.
      reconnecting: () => {},
      state: (state, error) => {
        if (this.closed) return
        if (state === 'ready') { this.watchFailed = false; this.releaseLive() } else if (state === 'error') { this.watchFailed = true; this.token = null; this.releaseLive() }
        this.events.state(state, error)
      }
    }, inquiryLiveLimit, 16 * 1024 * 1024, resume)
  }
  get isKept(): boolean { return this.keptShown }
  // #479: the rows that came before the room document was known are drawn once it is (the room's start).
  changedNow(): void { if (this.ready) this.publish() }
  // #479: what to keep as the room closes — its live page as the server last confirmed it, with the token to resume from; a kept
  // page its listen has not answered yet is kept again as it was, with its own token (a chat room's history does the same,
  // history-reader.ts start). Nothing while it is not the live page (read up or around), failed, not yet answered, or without a token.
  keep(): { documents: FirestoreDocument[]; token: WatchResumeToken } | null {
    if (this.closed || !this.ready || !this.following || this.watchFailed || !this.token || !this.top.length) return null
    return { documents: [...this.top], token: this.token }
  }

  // RepliesList::loadBefore: the page before the window's oldest row. A window that reaches the newest stays joined to
  // the live page, so new messages are still added below while older ones are read; past the limit it gives up its
  // newest rows instead (history-reader.ts older).
  async older(): Promise<void> {
    if (this.paging) return this.paging
    const before = this.window.before
    if (this.closed || !this.ready || !this.window.hasMore || !before) return
    const epoch = this.epoch, pageAbort = new AbortController()
    this.pageAbort = pageAbort
    if (this.following) this.attached = true
    this.following = false
    this.observeRows()
    const task = (async (): Promise<void> => {
      try {
        const cutoff = this.cutoff()
        let readTime: WatchReadTime | undefined
        // B327: nothing at or before this account's own boundary, so a page is not spent on rows it would not show.
        const query = pageQuery(this.parent, before, 'older', cutoff === null ? null : positionAt(cutoff, ''), inquiryPageSize + 1)
        const rows = await this.reader.query(this.parent, query, AbortSignal.any([this.signal, pageAbort.signal]), time => { readTime = time })
        if (this.closed || epoch !== this.epoch) return
        // Self-review 8 F2 (Android's sameStart): the window no longer starts where this page was read from — the joined
        // window gave up its oldest rows as new messages came (R6) — so the page is let go rather than joined across the
        // rows that left, and the next read up starts where the window starts now.
        if (!this.window.before || comparePosition(this.window.before, before) !== 0) return
        this.stamp(rows, readTime)
        const sorted = this.sorted(rows)
        if (sorted.some(doc => comparePosition(this.position(doc), before) >= 0)) throw new ReadFailure('data')
        for (const doc of sorted.slice(0, inquiryPageSize)) this.rows.set(doc.name, doc)
        const all = this.sorted(this.rows.values())
        if (all.length > inquiryWindowLimit) { this.attached = false; this.window = { ...this.window, newerAvailable: true } }
        this.rows = new Map(all.slice(-inquiryWindowLimit).map(doc => [doc.name, doc]))
        const oldest = sorted[Math.min(inquiryPageSize, sorted.length) - 1]
        this.window = { ...this.window, hasMore: sorted.length > inquiryPageSize, before: oldest ? this.position(oldest) : before }
        this.observeRows(); this.publish()
      } catch (error) {
        if (this.closed || epoch !== this.epoch) return
        recordHistoryStep('inquiry-older-failed', error instanceof ReadFailure ? error.code : 'unknown')
        throw error
      }
    })()
    this.paging = task
    try { await task } finally { if (this.paging === task) this.paging = null; if (this.pageAbort === pageAbort) this.pageAbort = null }
  }

  // S2 (tdesktop RepliesList::buildFromData → computeInboxReadTillFull → loadAround, data_replies_list.cpp:366-389): the
  // first message after `readTill` that `candidate` takes (the other side's), found reading up to unreadPages pages of
  // unreadPageRows from the read position on, as a chat finds it (history-reader.ts unreadTarget); null: none there.
  async unreadTarget(readTill: ReadCursor, candidate: (doc: FirestoreDocument) => boolean): Promise<MessagePosition | null> {
    if (this.closed) return null
    const cutoff = this.cutoff(), start = positionAt(readTill.at, '')
    const from = cutoff !== null && cutoff > readTill.at ? positionAt(cutoff, '') : start
    let after: FirestoreDocument | null = null
    for (let page = 0; page < unreadPages; page++) {
      const query: WireObject = { from: [{ collectionId: 'messages' }], where: { fieldFilter: { field: { fieldPath: 'createdAt' }, op: 'GREATER_THAN_OR_EQUAL', value: positionValue(from) } },
        orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'ASCENDING' }, { field: { fieldPath: '__name__' }, direction: 'ASCENDING' }], limit: { value: unreadPageRows },
        ...(after ? { startAt: { before: false, values: [positionValue(this.position(after)), { referenceValue: after.name }] } } : {}) }
      const rows = await this.reader.query(this.parent, query, this.signal)
      if (this.closed) return null
      const ascending = this.sorted(rows).reverse()
      for (const doc of ascending) if (!readCovers(readTill, readCursor(this.position(doc))) && candidate(doc)) return this.position(doc)
      if (ascending.length < unreadPageRows) return null
      after = ascending.at(-1)!
    }
    return null
  }

  // RepliesList::loadAround (data_replies_list.cpp:528-582, add_offset −limit/2): half a page each side of `target`, the
  // target among the older half. With nothing more after, the window reaches the newest and joins the live page; otherwise
  // it stands on its own — the live page stops and new messages are not added (applyUpdate :489-492) until reading down
  // reaches them. The rows on screen stay until the new ones are here.
  // Self-review 7 R5: true when it moved the window; false when something newer let it go (latest, another around, the room
  // closing) — that ends quietly, as a page read up or down does, instead of as a failure.
  // Self-review 10 F2: `stop` — the reader that asked for it has let it go (an inquiry room's late read around its first
  // unread, which the person's move or release ends); its rows are not put in, as for something newer.
  async around(target: MessagePosition, stop?: AbortSignal): Promise<boolean> {
    if (this.closed) return false
    this.cancelPage()
    const epoch = this.epoch, pageAbort = new AbortController()
    this.pageAbort = pageAbort
    let moved = false
    const task = (async (): Promise<void> => { try {
      const cutoff = this.cutoff(), bound = cutoff === null ? null : positionAt(cutoff, '')
      const earlier = pageQuery(this.parent, target, 'older', bound, inquiryAroundHalf + 1)
      earlier.startAt = { before: true, values: [positionValue(target), { referenceValue: `${this.parent}/messages/${target.id}` }] }
      const signal = AbortSignal.any([this.signal, pageAbort.signal, ...(stop ? [stop] : [])])
      let olderTime: WatchReadTime | undefined, newerTime: WatchReadTime | undefined
      const [olderRows, newerRows] = await Promise.all([
        this.reader.query(this.parent, earlier, signal, time => { olderTime = time }),
        this.reader.query(this.parent, pageQuery(this.parent, target, 'newer', bound, inquiryAroundHalf + 1), signal, time => { newerTime = time })])
      if (this.closed || epoch !== this.epoch || stop?.aborted) return
      this.stamp(olderRows, olderTime); this.stamp(newerRows, newerTime)
      const before = this.sorted(olderRows), after = this.sorted(newerRows).reverse()
      if (before.some(doc => comparePosition(this.position(doc), target) > 0) || after.some(doc => comparePosition(this.position(doc), target) <= 0)) throw new ReadFailure('data')
      const olderPage = before.slice(0, inquiryAroundHalf), newerPage = after.slice(0, inquiryAroundHalf), atNewest = after.length <= inquiryAroundHalf
      this.following = false; this.attached = atNewest
      if (!atNewest) { this.stopTail?.(); this.stopTail = null }
      this.rows = new Map([...newerPage, ...olderPage].map(doc => [doc.name, doc]))
      this.window = { ...this.window, hasMore: before.length > inquiryAroundHalf, newerAvailable: !atNewest,
        before: olderPage.length ? this.position(olderPage.at(-1)!) : null }
      // Reaching the newest, it joins the live page — listened to again if it had stopped.
      if (atNewest && !this.stopTail) this.start()
      // Self-review 8 F5: a window read around a message is one to read from — also one opened while «최근 메시지로 이동»
      // waited for the live page (R3), which it stopped before that page could say so.
      this.ready = true
      moved = true
      this.observeRows(); this.publish()
    } catch (error) {
      if (this.closed || epoch !== this.epoch || stop?.aborted) return
      throw error
    } })()
    this.paging = task
    try { await task } finally { if (this.paging === task) this.paging = null; if (this.pageAbort === pageAbort) this.pageAbort = null }
    return moved
  }

  // RepliesList::loadAfter (:630-668): the page after the window's newest row. Past the limit the window gives up its
  // oldest rows; reaching the newest it joins the live page, which is listened to again from now.
  async newer(): Promise<void> {
    if (this.paging) return this.paging
    const after = this.window.after
    // Self-review 8 F1: not from a window let go while the live page has not answered (latest).
    if (this.closed || !this.ready || !this.window.newerAvailable || !after) return
    const epoch = this.epoch, pageAbort = new AbortController()
    this.pageAbort = pageAbort
    const task = (async (): Promise<void> => {
      try {
        const cutoff = this.cutoff()
        let readTime: WatchReadTime | undefined
        const rows = await this.reader.query(this.parent, pageQuery(this.parent, after, 'newer', cutoff === null ? null : positionAt(cutoff, ''), inquiryPageSize + 1),
          AbortSignal.any([this.signal, pageAbort.signal]), time => { readTime = time })
        if (this.closed || epoch !== this.epoch) return
        this.stamp(rows, readTime)
        const ascending = this.sorted(rows).reverse()
        if (ascending.some(doc => comparePosition(this.position(doc), after) <= 0)) throw new ReadFailure('data')
        for (const doc of ascending.slice(0, inquiryPageSize)) this.rows.set(doc.name, doc)
        let all = this.sorted(this.rows.values())
        if (all.length > inquiryWindowLimit) {
          all = all.slice(0, inquiryWindowLimit)
          this.window = { ...this.window, hasMore: true, before: this.position(all.at(-1)!) }
        }
        this.rows = new Map(all.map(doc => [doc.name, doc]))
        if (ascending.length <= inquiryPageSize) {
          this.attached = true; this.window = { ...this.window, newerAvailable: false }
          this.stopTail?.(); this.stopTail = null
          this.start()
        }
        this.observeRows(); this.publish()
      } catch (error) {
        if (this.closed || epoch !== this.epoch) return
        recordHistoryStep('inquiry-newer-failed', error instanceof ReadFailure ? error.code : 'unknown')
        throw error
      }
    })()
    this.paging = task
    try { await task } finally { if (this.paging === task) this.paging = null; if (this.pageAbort === pageAbort) this.pageAbort = null }
  }

  // «최근 메시지로 이동» in a window that does not reach the newest (tdesktop showAtEnd → around the end): the live page
  // again, its older rows let go.
  latest(): void {
    if (this.closed) return
    this.cancelPage()
    this.following = true; this.attached = false
    // Self-review 7 R3: a window whose live page had stopped (read around a message) is let go at once — until the live
    // page answers there is no window to read pages up or down from (tdesktop showAtEnd: around the end, read again).
    // Self-review 8 F1: and until it answers the rows on screen are that old window's, not the room's end — it does not
    // reach the newest until the live page's first snapshot says so (start), so the room's wait for its end (R2) waits for
    // that page. ↓ again meanwhile keeps waiting.
    if (!this.stopTail || !this.ready) {
      this.ready = false
      this.window = { ...this.window, hasMore: false, newerAvailable: true, before: null }
      if (!this.stopTail) this.start()
      this.observeRows(); this.publish(); return
    }
    this.rows = new Map(this.top.map(doc => [doc.name, doc]))
    this.window = { ...this.window, hasMore: this.top.length >= inquiryLiveLimit, newerAvailable: false, before: this.edge(this.top.at(-1)) }
    this.observeRows(); this.publish()
  }

  close(): void {
    if (this.closed) return
    this.closed = true; this.cancelPage(); this.abort.abort(); this.stopTail?.(); this.stopTail = null; this.rowGroups.stop(); this.releaseLive()
  }

  // An older row's watch failed (its stream ended, or the server refused it): the window goes back to the live page,
  // which carries on — as a chat's history starts again from its newest, here without emptying the room.
  private rowsFailed(error: ReadFailure): void {
    if (this.closed) return
    recordHistoryStep('inquiry-rows-failed', error.code)
    this.latest()
  }
  private observeRows(): void {
    if (this.following) { this.rowGroups.stop(); return }
    const live = this.attached ? new Set(this.top.map(doc => doc.name)) : new Set<string>()
    this.rowGroups.observe(new Set([...this.rows.keys()].filter(name => !live.has(name))))
  }
  private publish(): void {
    if (this.closed) return
    this.window = { ...this.window, after: this.edge(this.sorted(this.rows.values())[0]) }
    this.events.changed()
  }
  private cancelPage(): void { this.epoch++; this.pageAbort?.abort(); this.pageAbort = null; this.paging = null }
  private position(doc: FirestoreDocument): MessagePosition { return inquiryRowPosition(doc) }
  private edge(doc: FirestoreDocument | undefined): MessagePosition | null { return doc ? this.position(doc) : null }
  private sorted(rows: Iterable<FirestoreDocument>): FirestoreDocument[] {
    return [...rows].sort((a, b) => comparePosition(this.position(b), this.position(a)))
  }
  private stamp(docs: Iterable<FirestoreDocument>, readTime: WatchReadTime | undefined): void {
    if (!readTime) return
    for (const doc of docs) {
      const known = this.readAt.get(doc)
      if (!known || compareReadTime(known, readTime) < 0) this.readAt.set(doc, readTime)
    }
  }
}
