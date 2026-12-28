import type { ChatMessage, MessagePosition } from '../../shared/model'
import { comparePosition } from '../../shared/model'
import { searchFold, searchText, type SearchHit, type SearchSnapshot, type SharedMediaFilter } from '../../shared/search'
import { findTextLinks, linkTarget } from '../../shared/text-links'
import type { MediaRequest } from '../../shared/media'
import { mediaResources } from '../media/media-document'
import type { FirestoreReader } from '../network/firestore-rpc'
import { serverNow } from '../network/server-clock'
import { decodeMessage, senderNameOf, documents, expiry, messagesQuery, pageSize, rawPosition, refusedWithoutLine, ReadFailure, type FirestoreDocument, type ReadDialog, roomMediaNames, type WireObject } from '../network/firestore-values'
import { tr } from '../../shared/i18n'
import { shownWords } from '../../shared/event-date'
import { inCategory } from '../../shared/forum'

const resultLimit = 160, byteLimit = 8 * 1024 * 1024, scanPages = 5

// #507: how far a shared media tab has read its room — the newest message seen, where the next page begins, whether the room
// goes on, and the pages of a scan left half-way. tdesktop's Storage::SharedMedia keeps this beside the ids (its slices'
// ranges and full counts, storage_sparse_ids_list.h), so «none here» is an answer it holds, not a question asked again.
export interface ScanPlace { top?: MessagePosition; cursor?: MessagePosition; scanned: number; hasMore: boolean; limited: boolean; left: number }

// Review 14:4x (inquiry search): the room a search reads — a chat's messages, or an inquiry room's
// (channel-inquiries.ts inquirySearchSpace) — and how its rows are read: one page before a cursor, newest first
// (pageSize + 1), a row's place in the server's order, the message it shows (null: not one search shows) and who wrote it.
export interface SearchSpace {
  readonly parent: string
  page(cursor: MessagePosition | undefined): WireObject
  position(doc: FirestoreDocument): MessagePosition
  message(doc: FirestoreDocument): ChatMessage | null
  sender(message: ChatMessage): string
  // P2 gaps-11 #13: a chat's results show who sent them (dialogs_layout.cpp:1279-1288 item->displayFrom()); an inquiry's do not.
  readonly faces?: boolean
  readonly held?: () => readonly FirestoreDocument[]
}
// A chat's messages, read as a chat's search always read them.
// Decide-86b F3 (iOS ChatRoomView+Search.swift:14 topicFilterCategoryId): `topic` — a forum group's topic chosen when the search
// started; a message of another topic is no result.
export function chatSearchSpace(dialog: ReadDialog, topic: string | null = null): SearchSpace {
  return { parent: `${documents}/chats/${dialog.summary.id}`, faces: true, page: cursor => messagesQuery(dialog, cursor), position: doc => rawPosition(doc, dialog.summary.id),
    message: doc => {
      const message = decodeMessage(doc, dialog), forum = dialog.summary.forum
      return message && topic && forum && !inCategory(message, forum, topic) ? null : message
    }, sender: message => senderNameOf(dialog, message.senderId), held: () => dialog.held?.list() ?? [] }
}

// A search owns bounded server reads independently of the displayed history.
// It never emits messages, creates notification candidates or acknowledges reads.
export class MessageSearch {
  private readonly abort = new AbortController()
  private readonly rows = new Map<string, FirestoreDocument>()
  private stops: (() => void)[] = []
  private watchGeneration = 0
  private currentGroups = new Set<number>()
  private groupCount = 0
  private cursor: MessagePosition | undefined
  private task: Promise<SearchSnapshot> | null = null
  private closed = false
  private failed = false
  private scanning = false
  // #507: the pages read and the ones left of the scan under way; `quiet`: what is shown stands while only the newest messages are read.
  private pages = 0
  private left = 0
  private top: MessagePosition | undefined
  private quiet = false
  private checking = false
  private timer?: ReturnType<typeof setTimeout>
  private value: SearchSnapshot
  constructor(readonly id: string, readonly dialog: ReadDialog, query: string, private readonly reader: FirestoreReader,
    private readonly changed: (snapshot: SearchSnapshot) => void, private readonly nextRevision: () => number, private readonly filter: SharedMediaFilter | null = null,
    private readonly hidden: (messageId: string) => boolean = () => false, private readonly space: SearchSpace = chatSearchSpace(dialog),
    kept: readonly FirestoreDocument[] = [], private readonly resumed: ScanPlace | null = null) {
    this.value = { id, query, revision: 0, status: 'loading', hits: [], scanned: 0, hasMore: true, limited: false, message: '' }
    // #288: the room's last shared media rows, drawn at once while the server is read again (tdesktop data_shared_media.cpp:187-195
    // answers from the slice it holds, then asks for the rest, :126). Each is matched again when drawn and watched after the scan.
    if (filter) for (const doc of kept) if (doc.name.startsWith(`${this.space.parent}/messages/`)) this.rows.set(doc.name, doc)
    if (filter && resumed) {
      this.pages = 1; this.top = resumed.top; this.cursor = resumed.cursor; this.left = resumed.left
      this.value = { ...this.value, scanned: resumed.scanned, hasMore: resumed.hasMore, limited: resumed.limited }
    }
  }
  get sharedFilter(): SharedMediaFilter | null { return this.filter }
  // #288: a shared media tab's rows, kept by the session for the next time this room's tab opens. #479 ⑤: also while it is still
  // scanning — what it read is not dropped for a read under way (tdesktop Storage::SharedMedia keeps each kind's list,
  // storage_shared_media.h:271-304); the next open draws them and scans again behind them.
  keptRows(): FirestoreDocument[] | null {
    return this.filter && !this.value.query && !this.closed && !this.failed && (this.rows.size || this.pages) ? [...this.rows.values()] : null
  }
  // #507: with them, how far they were read; null before the first page.
  keptPlace(): ScanPlace | null {
    return this.filter && !this.value.query && !this.closed && !this.failed && this.pages ? { top: this.top, cursor: this.cursor, scanned: this.value.scanned, hasMore: this.value.hasMore, limited: this.value.limited, left: this.left } : null
  }
  get snapshot(): SearchSnapshot { return { ...this.value, hits: [...this.value.hits] } }
  private match(doc: FirestoreDocument): { message: ChatMessage; hit: SearchHit } | null {
    const message = this.space.message(doc)
    // B327b: a message deleted for me is gone from search and shared media too, as from the history.
    if (!message || message.encrypted || message.system || !message.readEligible || !message.version || message.kind === 'unsupported' || this.hidden(message.id)) return null
    if (this.filter) return this.matchShared(message)
    const fields = [shownWords(message), message.caption ?? '', ...(message.attachments ?? []).filter(item => item.kind === 'file' && !item.blind).map(item => item.name)]
    const field = fields.map(searchText).find(text => searchFold(text).includes(searchFold(this.value.query)))
    if (!field) return null
    const at = searchFold(field).indexOf(searchFold(this.value.query)), start = Math.max(0, at - 60)
    const end = Math.min(field.length, at + this.value.query.length + 120)
    return { message, hit: { id: message.id, position: message.position, kind: message.kind,
      sender: this.space.sender(message), senderId: this.space.faces ? message.senderId : undefined,
      snippet: `${start ? '…' : ''}${field.slice(start, end)}${end < field.length ? '…' : ''}` } }
  }
  // The shared media tabs keep whole messages, so their pictures can be drawn and opened from the panel.
  private matchShared(message: ChatMessage): { message: ChatMessage; hit: SearchHit } | null {
    const parts = (message.attachments ?? []).filter(part => !part.blind)
    const hit = (snippet: string): { message: ChatMessage; hit: SearchHit } => ({ message, hit: { id: message.id, position: message.position, kind: message.kind,
      sender: this.space.sender(message), snippet, message } })
    if (this.filter === 'media') return (message.kind === 'image' || message.kind === 'video') && !message.circular && parts.length ? hit(message.caption ?? '') : null
    // #77: a search on «파일» or «링크» keeps the messages whose file names or words (the address among them) have it,
    // as Telegram's Shared Media search over files and links does (tdesktop data_shared_media.cpp:88-96).
    const query = searchFold(this.value.query)
    const has = (...fields: string[]): boolean => !query || fields.some(field => searchFold(field).includes(query))
    if (this.filter === 'files') return message.kind === 'file' && parts.length && has(...parts.map(part => part.name), message.caption ?? '') ? hit(parts.map(part => part.name).join(', ')) : null
    // #81 ⓓ: tdesktop's RoundVoiceFile list — voice messages and round video messages (info_media_buttons.cpp:55 · :114).
    if (this.filter === 'voice') return (message.kind === 'voice' || (message.kind === 'video' && message.circular === true)) && parts.length ? hit('') : null
    const text = message.kind === 'text' ? message.text : message.caption ?? ''
    const link = findTextLinks(text).find(item => item.kind === 'url')
    return link && has(text, linkTarget(link)) ? hit(linkTarget(link)) : null
  }
  // #906: the room's messages kept for this account alone, among what was read so far: one from before it comes when the reading gets there.
  private held(): readonly FirestoreDocument[] {
    const held = this.space.held?.() ?? []; if (!held.length) return held
    return held.filter(doc => !this.rows.has(doc.name) && (!this.value.hasMore || (this.cursor !== undefined && comparePosition(this.space.position(doc), this.cursor) >= 0)))
  }
  private docOf(messageId: string): FirestoreDocument | undefined {
    const name = `${this.space.parent}/messages/${messageId}`; return this.rows.get(name) ?? this.held().find(doc => doc.name === name)
  }
  heldChanged(): void { this.publish() }
  // #508: a shown message as the list holds it, for the viewer that opens it (viewed-message.ts).
  mediaDocument(messageId: string): FirestoreDocument | null {
    const doc = this.closed || this.failed || !this.filter ? undefined : this.docOf(messageId)
    return doc && this.match(doc) ? doc : null
  }
  mediaResource(request: MediaRequest) {
    if (this.closed || this.failed || !this.filter) return null
    const doc = this.docOf(request.messageId)
    const matched = doc ? this.match(doc) : null
    if (!doc || !matched || matched.message.version !== request.version) return null
    return mediaResources(doc, roomMediaNames(doc, this.dialog), matched.message.kind, false)[request.index] ?? null
  }
  target(messageId: string): MessagePosition | null {
    // P2 gaps-85 Q1 (compose_search.cpp:1053-1072): a result held is a target while the search still loads, as tdesktop's is.
    if (this.closed || this.failed || (this.value.status !== 'ready' && this.value.status !== 'loading')) return null
    const doc = this.docOf(messageId)
    return doc ? this.match(doc)?.message.position ?? null : null
  }
  updateNames(names: Record<string, string>): void { this.dialog.participantNames = names; this.publish() }
  hiddenChanged(): void { this.publish() }
  private stopWatches(): void {
    this.watchGeneration++; for (const stop of this.stops) stop()
    this.stops = []; this.currentGroups.clear(); this.groupCount = 0
  }
  private watch(): void {
    this.stopWatches()
    const generation = this.watchGeneration, names = [...this.rows.keys()]
    this.groupCount = Math.ceil(names.length / pageSize)
    for (let offset = 0; offset < names.length; offset += pageSize) {
      const group = names.slice(offset, offset + pageSize)
      const stop = this.reader.watch({ documents: { documents: group } }, this.abort.signal, {
        snapshot: entries => {
          if (this.closed || this.failed || generation !== this.watchGeneration) return
          this.currentGroups.add(offset)
          for (const name of group) {
            const doc = entries.get(name)
            if (doc) this.rows.set(name, doc); else this.rows.delete(name)
          }
          this.publish()
        }, state: (state, error) => {
          // #508: a line that drops takes nothing away — the rows stay as they were read and the listen goes on by itself.
          if (!this.closed && !this.failed && generation === this.watchGeneration && state === 'error') this.fail(error ?? new ReadFailure('network'))
        }, reconnecting: () => {}
      }, group.length, undefined, undefined, { shared: true })
      if (this.closed || this.failed || generation !== this.watchGeneration) { stop(); return }
      this.stops.push(stop)
    }
  }
  private publish(): void {
    if (this.closed || this.failed) return
    clearTimeout(this.timer)
    try {
      const docs = [...this.rows.values(), ...this.held()]
      if (docs.reduce((sum, doc) => sum + JSON.stringify(doc).length, 0) > byteLimit) throw new ReadFailure('data')
      this.value.hits = docs.flatMap(doc => { const match = this.match(doc); return match ? [match.hit] : [] })
        .sort((a, b) => comparePosition(b.position, a.position))
      this.value.status = !this.quiet && (this.scanning || this.currentGroups.size < this.groupCount) ? 'loading' : 'ready'
      const now = serverNow(), nextExpiry = docs.map(expiry).filter((time): time is number => time !== null && time > now).sort((a, b) => a - b)[0]
      if (nextExpiry) this.timer = setTimeout(() => this.publish(), Math.min(2147483647, Math.max(1, nextExpiry - now + 1)))
      this.value.revision = this.nextRevision(); this.changed(this.snapshot)
    } catch { this.fail(new ReadFailure('data')) }
  }
  private fail(error: ReadFailure): void {
    if (this.closed || this.failed || refusedWithoutLine(this.dialog, error)) return
    this.failed = true; this.abort.abort(); this.stopWatches(); clearTimeout(this.timer); this.rows.clear()
    this.value = { ...this.value, revision: this.nextRevision(), hits: [], hasMore: false, status: 'error', message: error.message }
    this.changed(this.snapshot)
  }
  // #507: a tab opening again draws what it showed last, with no spinner, and only the messages newer than it are read; a scan
  // left half-way goes on from its place.
  open(): Promise<SearchSnapshot> {
    if (!this.resumed) return this.more()
    this.quiet = !this.left; this.scanning = true; this.checking = true; this.publish()
    return this.run(this.renew())
  }
  private run(task: Promise<SearchSnapshot>): Promise<SearchSnapshot> {
    this.task = task
    void task.finally(() => { if (this.task === task) this.task = null })
    return task
  }
  private async renew(): Promise<SearchSnapshot> {
    try {
      const before = this.top
      let cursor: MessagePosition | undefined, reached = false
      for (let page = 0; page < scanPages && !reached; page++) {
        const rows = await this.reader.query(this.space.parent, this.space.page(cursor), this.abort.signal)
        if (this.closed || this.failed) return this.snapshot
        const sorted = rows.sort((a, b) => comparePosition(this.space.position(b), this.space.position(a)))
        if (cursor && sorted.some(doc => comparePosition(this.space.position(doc), cursor!) >= 0)) throw new ReadFailure('data')
        const pageRows = sorted.slice(0, pageSize), last = pageRows.at(-1), end = sorted.length <= pageSize
        for (const doc of pageRows) { if (this.match(doc)) this.rows.set(doc.name, doc); else this.rows.delete(doc.name) }
        this.value.scanned += pageRows.filter(doc => !before || comparePosition(this.space.position(doc), before) > 0).length
        if (page === 0) this.top = pageRows[0] ? this.space.position(pageRows[0]) : undefined
        if (last) cursor = this.space.position(last)
        reached = end || !last || (before !== undefined && comparePosition(this.space.position(last), before) <= 0)
        if (end) { this.value.hasMore = false; this.value.limited = false; this.cursor = cursor; this.left = 0 }
        if (!before) break
      }
      // More new messages than five pages, or a room that was empty: the next page goes on from here.
      if (!reached) { this.cursor = cursor; this.value.hasMore = true; this.value.limited = false; this.left = 0 }
      this.trim()
    } catch (error) {
      if (this.closed || this.failed) return this.snapshot
      // The line went: what is shown stays, and the next opening asks again. A refusal or bad data ends it as before.
      if (!(error instanceof ReadFailure) || error.code !== 'network') { this.fail(error instanceof ReadFailure ? error : new ReadFailure('network')); return this.snapshot }
    }
    this.checking = false
    if (this.left && this.value.hasMore && !this.value.limited) return this.scan()
    this.scanning = false; this.left = 0; this.watch(); this.publish()
    return this.snapshot
  }
  // The newest rows stay within the limits: the oldest give way to them.
  private trim(): void {
    const rows = [...this.rows.values()].sort((a, b) => comparePosition(this.space.position(b), this.space.position(a)))
    let bytes = rows.reduce((sum, doc) => sum + JSON.stringify(doc).length, 0)
    while (rows.length > resultLimit || bytes > byteLimit) { const doc = rows.pop()!; bytes -= JSON.stringify(doc).length; this.rows.delete(doc.name); this.value.limited = true }
  }
  more(): Promise<SearchSnapshot> {
    // «더 보기» pressed while the newest are being read: its own pages come after them.
    if (this.task && this.checking && this.quiet) return this.task.then(() => this.more())
    if (this.task) return this.task
    if (this.closed || this.failed || !this.value.hasMore || this.value.limited) return Promise.resolve(this.snapshot)
    this.quiet = false; this.left = scanPages; this.scanning = true; this.publish()
    return this.run(this.scan())
  }
  private async scan(): Promise<SearchSnapshot> {
    try {
      for (; this.left > 0 && this.value.hasMore && !this.value.limited; this.left--) {
        const rows = await this.reader.query(this.space.parent, this.space.page(this.cursor), this.abort.signal)
        if (this.closed || this.failed) return this.snapshot
        const sorted = rows.sort((a, b) => comparePosition(this.space.position(b), this.space.position(a)))
        if (this.cursor && sorted.some(doc => comparePosition(this.space.position(doc), this.cursor!) >= 0)) throw new ReadFailure('data')
        const pageRows = sorted.slice(0, pageSize)
        let bytes = [...this.rows.values()].reduce((sum, doc) => sum + JSON.stringify(doc).length, 0)
        for (const doc of pageRows) if (this.match(doc)) {
          const size = JSON.stringify(doc).length
          // A row already kept (#288) is read again in place, not added.
          if (this.rows.has(doc.name)) { this.rows.set(doc.name, doc); continue }
          if (this.rows.size >= resultLimit || bytes + size > byteLimit) { this.value.limited = true; break }
          this.rows.set(doc.name, doc); bytes += size
        }
        const last = pageRows.at(-1)
        if (!this.cursor && pageRows[0]) this.top = this.space.position(pageRows[0])
        if (last) this.cursor = this.space.position(last)
        this.pages++; this.value.scanned += pageRows.length; this.value.hasMore = sorted.length > pageSize
        if (this.rows.size >= resultLimit && this.value.hasMore) this.value.limited = true
        // Existing matches remain under their current document subscriptions.
        // Newly matched documents acquire subscriptions after this bounded scan.
      }
      if (!this.closed && !this.failed) { this.scanning = false; this.left = 0; this.watch(); this.publish() }
    } catch (error) {
      if (this.closed || this.failed) return this.snapshot
      // #508: the line went half-way: the rows already found stay, and «더 보기» asks for the rest again.
      if (this.rows.size && error instanceof ReadFailure && error.code === 'network') { this.scanning = false; this.left = 0; this.watch(); this.publish() }
      else this.fail(error instanceof ReadFailure ? error : new ReadFailure('network'))
    }
    return this.snapshot
  }
  close(): void {
    if (this.closed) return
    this.closed = true; this.abort.abort(); this.stopWatches(); clearTimeout(this.timer); this.rows.clear()
    this.value = { ...this.value, revision: this.nextRevision(), status: 'closed', hits: [], hasMore: false, message: tr('검색이 종료되었습니다. 다시 검색해 주세요.') }
    this.changed(this.snapshot)
  }
}
